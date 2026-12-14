# server: live stream

Two WebSocket endpoints of the `api` process ([ADR-0025](../architecture/adr/0025-ws-server-library.md), `ws` library, `noServer`) and the worker's stats publisher. Code: `apps/server/src/live/`, constants in `live/config.ts`. Contract: `wsRoutes`, `LiveMessage`, `PinMessage` in `@scry/shared`. CoinGecko cost and priorities: [server-coingecko.md](server-coingecko.md).

## Access

Access is checked on the HTTP `upgrade` event, before the handshake, with the same functions as the HTTP routes (`auth.installOf`, `auth.jwtOf`). Tokens in the query string are rejected. A refused upgrade gets a plain HTTP status and the socket closes: `404` (foreign path, or a pool known to be missing), `401` (missing or foreign token), `400` (bad parameters), `429` (a limit), `503` (shutdown), `500` (internal error).

## `WS /v1/live?pool=<address>&token=<mint>`

- Header `x-install-token`. `pool` and `token` are addresses. Mainnet data only.
- Trades come from the REST endpoint `pools/{pool}/trades` at priority P2, not from the CoinGecko WebSocket (measured: 126 credits for one five-minute card). One poll per pool per process, shared by the pool's sockets, every `LIVE_POLL_MS` (10 s).
- A CoinGecko error skips the tick (the governor never refuses P2); sockets stay open.
- On subscribe the socket gets the last 20 trades (oldest first), then only new ones, at most 50 per tick. A `trade` message carries `at`, `side`, `usd`, `wallet` (transaction sender), `tx`, `insider`.
- `insider` is true when the wallet is in the stored insider set of `token`. The set is read on subscribe and at most once a minute; with no stored set the flag is false. This path never builds a set.
- `price` is sent after a tick when the newest trade's price for `token` differs from the last one sent to that socket.
- `stats` is not computed here. The worker publishes it to a Redis channel per pool; each api process keeps one subscriber connection, validates every payload with `LiveMessage` and drops anything that is not `stats`.
- To tell the worker which pools matter, the api adds the pool to a Redis sorted set (score = expiry, 60 s) on subscribe and every 20 s while the pool has sockets.

## `WS /v1/live/pins?mints=<a,b,c>`

- Header `Authorization: Bearer <JWT>`. `mints`: 1 to 5 distinct addresses, otherwise `400`.
- On connect, one `pin` message per mint. `level` is the level of the newest stored X-Ray verdict, if it is not older than an hour, else `null`. `incidentLevel` is the highest level among the wallet's open incidents for the mint (same visibility as `GET /v1/incidents`), 0 if none.
- Then it re-reads every 5 s and sends changes only. No CoinGecko calls; two database queries per socket per round.

**The app does not use this endpoint.** The server accepts pins and the contract defines them, but the mobile app has no client for `wsRoutes.livePins`: pins live on the device (`features/bubble`) and only `/v1/live` is opened (`features/xray/data-access/use-live-stream.ts`).

## Protection rules

| Rule | Limit (constant) | What the client sees |
| --- | --- | --- |
| Sockets per install on `/v1/live` | 3 (`LIVE_MAX_SOCKETS_PER_INSTALL`) | fourth upgrade: `429` |
| Sockets per wallet on pins | 2 (`PINS_MAX_SOCKETS_PER_WALLET`) | third upgrade: `429` |
| Opens per minute, in process memory | 20 per install (`LIVE_OPENS_PER_MIN`), 30 per wallet (`PINS_OPENS_PER_MIN`) | `429` right after the access check |
| Distinct pools per process | 5 (`LIVE_MAX_POOLS`) | accepted, then closed with `1013` |
| Poll calls per process | `LIVE_MAX_POOLS` x 60 000 / `LIVE_POLL_MS` = 30 a minute | the tick is skipped, socket stays open |
| Poll cache | `CG_TTL.poolTradesLive` 5 s, below the poll interval | every tick reads fresh data |
| Pool unknown to CoinGecko (404) | remembered 10 min (`LIVE_NOT_FOUND_MS`), up to 1000 pools | open sockets closed with `4404`; new upgrades get `404` without a call |
| Idle `/v1/live` socket | 10 min after the last text frame (`LIVE_IDLE_MS`); pins have no idle limit | close `1000` |
| Ping | every 30 s (`LIVE_PING_MS`) | a socket with no pong is terminated |
| Unsent bytes | above 1 MB (`LIVE_MAX_BUFFERED`) | socket terminated |
| Incoming frame size | 1024 bytes | `ws` closes the socket |
| Shutdown | `preClose` hook | all sockets close with `1001` |

- The state of a pool (seen trades, last result, poll time) is kept until one poll interval after its last poll. A pool polled less than one interval ago is not polled on connect; a new socket gets a catch-up from the stored result.
- Trades are deduplicated by the CoinGecko row `id` (one transaction can hold several swaps), with the row values as fallback key. Up to 500 keys are remembered per pool.
- A socket slot is freed when the raw socket closes, even after a failed handshake. When a pool's last socket leaves, polling stops and the pool drops out of the wanted set within 60 s.

## The `stats` publisher (worker, `live/stats-stream.ts`)

- One connection to the CoinGecko stream (`wss://stream.coingecko.com/v1`, channel `OnchainPoolStats`), only while the process holds the leader lock. The key goes in the `x-cg-pro-api-key` header, never in the URL or a log line. Without `COINGECKO_API_KEY` there is no connection.
- Every 5 s it reads the wanted set, drops expired entries and takes at most `LIVE_MAX_POOLS` pools with the latest expiry. The connection is open while the set is non-empty and closes after it has been empty for 5 s. After `confirm_subscription` it sends `set_pools` with the whole set and `unset_pools` for departed pools.
- The `m5` window (`by`, `sl`, `bvo`, `svo`) becomes `buyers5m`, `sellers5m`, `buyUsd5m`, `sellUsd5m`, is validated with `LiveMessage` and published. A message that fails validation (counted in `dropped`) or names a pool outside the set is not published; the connection stays.
- Each data message costs 0.1 credit (`STATS_MESSAGE_CREDITS`) at priority P3. When the governor refuses, the stream unsubscribes from all pools and waits at least 5 minutes (`STATS_REFUSED_HOLD_MS`).
- Reconnect backoff is 1 s doubling to 60 s with jitter, reset after `confirm_subscription` or an idle close. 30 s without frames, handshake included, is a dead connection; CoinGecko pings about every 10 s. `reject_subscription` or `reconnect: false` pauses like a refusal.
- Message shape (verified against the live stream, spike S4): a flat object with no envelope (`c`, `n`, `pa` without the network prefix, `t`, windows `m5` to `h24`). Service frames (`welcome`, `confirm_subscription`, codes, pings) are not billed. A code other than 2000 is logged once; CoinGecko's message text is not logged.

## Known limitations

- The process-level `upgrade` listener answers `404` to any upgrade request outside the two paths, for example `GET /health` with `Upgrade: h2c`.
- Open counters are per process: a second api replica doubles the effective limits.
- The pool slots are shared by all installs; a few installs with real pools can take all five.

## Client rules

Send credentials as handshake headers. On `/v1/live`, send a text frame at least every 10 minutes. On `1013` and `429` do not retry at once; on `1001` reconnect after a delay.

## Code and tests

`live/live.ts` (endpoints), `live/pins.ts`, `live/trades.ts`, `live/stats-stream.ts`. Tests: `live/live.test.ts`, `live/stats-stream.test.ts`; time and sockets are injected, no network.
