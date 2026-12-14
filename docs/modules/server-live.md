# server: live stream

Two WebSocket endpoints of the `api` process (ADR-0025, `ws` library, `noServer`). Code: `apps/server/src/live/`, constants: `live/config.ts`. Contract: `wsRoutes`, `LiveMessage`, `PinMessage` in `@scry/shared`.

## Access

The `upgrade` event of the Fastify HTTP server. Access is checked before the handshake with the HTTP routes' functions: `auth.installOf(headers)` (the shared part of `installAuth`) and `auth.jwtOf(headers, log)` (the shared part of `jwtAuth`). Query-string tokens are rejected. Responses before the handshake, after which the socket closes: `404` (foreign path), `401` (missing or foreign token), `400` (bad parameters), `429` (limit).

## `WS /v1/live?pool=<address>&token=<mint>`

- Header `x-install-token`. `pool`, `token`: `Address` schema; mainnet data only.
- Trades come from CoinGecko REST `onchain/networks/solana/pools/{pool}/trades` (priority 2 (live cards; never refused by the governor, so pools are bounded)), not from the CoinGecko WebSocket (spike S4: 126 credits per five-minute card). One poll per pool per process, shared by the pool's sockets, every `LIVE_POLL_MS` (10 s): up to 6 credits/min per open pool, at most 30/min per process (5 pools). A governor refusal or CoinGecko error skips the tick; sockets stay open.
- On subscribe: last 20 trades, oldest first, then new ones only (dedup by the CoinGecko row id, at most 50 per tick). `trade` message: `at`, `side`, `usd`, `wallet` (transaction sender), `tx`, `insider`.
- `insider` = the wallet is in the stored set of the token `token` (`insider_sets`, read with `excludedVoters` on subscribe and at most once a minute; no set: `false`; this path never builds a set).
- `price`: after a tick, if the price of `token` in the newest trade differs from the last one sent to this socket.
- `stats` is not computed here: the worker publishes the ready JSON of the `stats` message to the Redis channel `scry:live:pool:<pool>`. One subscribed connection (`duplicate()`) per process; the payload is validated with `LiveMessage`; invalid or non-`stats` messages are dropped.
- To tell the worker which pools are needed: `ZADD scry:live:want <now + 60000> <pool>` on subscribe and every 20 s while the pool has sockets.

## `WS /v1/live/pins?mints=<a,b,c>`

- Header `Authorization: Bearer <JWT>`. `mints`: 1 to 5 addresses (the server has no pin table, pins live on the device); otherwise `400`. Duplicates are removed.
- On connect, one `pin` message per mint: `level` = level of the latest stored X-Ray verdict not older than an hour (`xray_verdicts`), else `null`; `incidentLevel` = the highest level among this wallet's open incidents for the mint (`incidents` and `watches`, same visibility rule as `GET /v1/incidents`), 0 if none.
- Then every 5 s it re-reads and sends changes only. No CoinGecko calls. One query per socket (ceiling: a shared query for all sockets if pins become numerous).

## Rules against excess calls

- The poll has its own TTL, `CG_TTL.poolTradesLive` = 5 s (below `LIVE_POLL_MS`): every tick reads fresh data in one call.
- The pool state (seen trades, last result, poll time) is kept one more interval after the last socket leaves; a pool polled less than `LIVE_POLL_MS` ago is not polled on connect, and a new socket gets a catch-up from the stored result.
- Call budget per process: at most `LIVE_MAX_POOLS` x (60,000 / `LIVE_POLL_MS`) = 30 calls in any minute; a single counter in `tick`. A tick over budget is skipped; the socket stays open.
- A pool for which CoinGecko answered 404 is closed for all its sockets with `4404` ("pool not found") and remembered for 10 minutes (in memory, up to 1000 entries); an upgrade for it gets HTTP `404` without a call.
- Opens per minute: 20 per install, 30 per wallet (pins); `429` right after the access check. The counter is in process memory (one-minute windows); `hourlyHit` in Redis counts per hour, so it was not reused.
- Trade dedup by the CoinGecko row `id` (one transaction may hold several swaps), fallback key: the row's values. The install/wallet slot is released when the raw socket closes, even after a failed handshake.
- Duplicate `mints` give `400`.

## The `stats` publisher (process `worker`, `live/stats-stream.ts`)

- One connection to `wss://stream.coingecko.com/v1`, channel `OnchainPoolStats`, only under the leader lock (`lead()` creates it, `lose()` stops it: socket closed, no timers). The key goes in the header `x-cg-pro-api-key`, not in the URL and not in logs (only the host is logged). Without `COINGECKO_API_KEY` there is no connection (one log line).
- Every 5 s it reads the zset `scry:live:want`: it deletes expired entries and takes at most `LIVE_MAX_POOLS` pools with the latest expiry. The connection is open while the set is non-empty and closes once it has been empty for longer than 5 s. After `welcome`: `subscribe`; after `confirm_subscription`: `set_pools` with the whole set, and `unset_pools` for departed ones.
- The message's `m5` window: `by`/`sl`/`bvo`/`svo` become `buyers5m`/`sellers5m`/`buyUsd5m`/`sellUsd5m`, validated with `LiveMessage` and published to `scry:live:pool:<pool>`. Messages that fail validation (counted in `dropped`) or concern a pool outside the set are not published; the connection stays.
- Credits: each data message costs 0.1 credit (`STATS_MESSAGE_CREDITS`, SPEC 5.3, S4) at priority 3. On a governor refusal: unsubscribe from all pools and do not resubscribe for at least 5 minutes (`STATS_REFUSED_HOLD_MS`; the spec does not define the "window" length).
- Reconnect: 1 s, doubling to 60 s, with jitter; 30 s without frames (CoinGecko pings every 10 s) means a dead connection.
- The message shape was measured on the live stream on 13.12: data is a flat object (`c`="G5", `n`, `pa` without the network prefix, `t`, windows `m5…h24`), with no envelope. Service frames (`{code,message[,uuid]}`, `welcome`, `confirm_subscription`, `{type:"ping"}` about every 10 s) are not billed or counted as lost; a code other than 2000 is logged once, uninterpreted. `set_pools` with `solana:<pool>` and `unset_pools` are accepted.
- Socket protection: the `error` listener stays for the socket's whole life (closing during the handshake produces `error`); handshake and silence are bounded to 30 s; the reconnect pause backoff is reset only after `confirm_subscription`; `disconnect` is logged (`reason`); `reject_subscription` or `reconnect:false` pauses as on a governor refusal; CoinGecko's `message` text is not logged.

## Known limits

- The process-level `upgrade` listener answers `404` to any `Upgrade` request outside the live stream (for example `GET /health` with `Upgrade: h2c`).
- Several installs with real pools can take all five pool slots (open issue: slot fairness).

## Limits and close codes

| What | Value |
|---|---|
| `/v1/live` sockets per install | 3, the fourth upgrade gets `429` |
| Pins sockets per wallet | 2, the third gets `429` |
| Distinct pools per process | 5 (`LIVE_MAX_POOLS`); over the limit: accept and close with `1013` |
| `/v1/live` idle | 10 minutes after the client's last text frame: close `1000` (pins have no idle limit) |
| Ping | every 30 s, a socket with no pong is terminated |
| `bufferedAmount` | above 1 MB: the socket is terminated |
| Server shutdown | all sockets close with code `1001`, timers and the subscription connection are removed (the `preClose` hook: closing the Fastify server waits for open connections) |

When a pool's last socket closes: polling stops, the channel is unsubscribed, and `scry:live:want` is not refreshed (the entry expires on its own).

## What the mobile client must do

- Pass `x-install-token` or `Authorization` as handshake headers, not in the query.
- For `/v1/live`, send any text frame at least every 10 minutes while the card is open, or the server closes the socket with `1000`.
- For pins, pass `mints` (1–5 pinned tokens) and reconnect when the list changes.
- On `1013` and `429` do not retry at once; on `1001` reconnect after a delay.
