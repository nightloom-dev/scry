# server: CoinGecko

How the server reads CoinGecko (Pro API plus one WebSocket) within a daily credit budget. Code: `apps/server/src/cg/`.

## Endpoints, features and cache

Paths are relative to `/onchain/networks/solana` unless they start with `/`. TTL is the cache time in seconds (`cg/ttl.ts`).

| Endpoint | Feature | P | TTL |
| --- | --- | --- | --- |
| `tokens/{mint}/info` | fast verdict (X-Ray, resolve quick path, quote, Discover gainers), deep X-Ray, creator check for votes, clone check, insider-set job | 1, 3 | 300 |
| `tokens/{mint}?include=top_pools` | fast verdict, deep X-Ray, wallet X-Ray token supply | 1, 3 | 30 |
| `tokens/multi/{a,b,...}` (up to 50) | resolve names, clone check, RWA X-Ray, Discover, flag confirmation job, danger-vote baseline | 1, 3 | 60, baseline not cached |
| `/onchain/simple/networks/solana/token_price/{a,b}` | deep X-Ray price, quote reference price, saved-estimate, price poll (call-only and pin watches, SOL), Discover | 1, 2, 3 | 10 |
| `pools/{pool}` | deep X-Ray pool facts, resolve of a pool address | 1 | 30 |
| `pools/{pool}/liquidity_events` | deep X-Ray (R07), detector attribution, Discover LP dumps, insider-set job | 1, 0, 3 | 15 (Discover 900) |
| `pools/{pool}/trades` | detector attribution, live trades, RWA X-Ray flow | 0, 2, 1 | 10; live and RWA 5 |
| `tokens/{mint}/trades` | deep X-Ray creator and flow rules | 1 | 10 |
| `pools/{pool}/trades/range` | deep X-Ray early-trades window (up to 3 pages) | 1 | 3600 once the window is closed, else not cached |
| `tokens/{mint}/top_holders`, `top_traders`, `holders_chart` | deep X-Ray; holders and traders feed the insider set; `top_traders` is prefetched | 1, 3 | 120, 300, 1800 |
| `pools/{pool}/ohlcv/minute` | deep X-Ray one-hour price move | 1 | 60 |
| `pools/{pool}/ohlcv/second` | incident chart | 2 | 15 open window, 86 400 closed |
| `/onchain/search/pools` | resolve by symbol, clone check (up to 5 pages deep) | 1 | 300 |
| `/onchain/pools/megafilter` | Discover feeds (fresh, clean gainers, LP dumps, stocks), stock hints for the RWA job | 3 | 300 |
| `/onchain/wallets/{w}/pnl`, `balances` | wallet X-Ray, deep X-Ray personal context and creator PnL, RWA holdings, resolve | 1 | 120 |
| `wallets/{w}/trades`, `transfers` | wallet X-Ray (30 days, one page each) | 1 | 120 |
| `/news`, `/insights` (`coin_id`) | deep X-Ray headline and insight, listed coins only | 1 | 600 |
| `/rwas/list`, `/rwas/{id}`, `/rwas/{id}/market_chart` | RWA X-Ray, ticker lookup, daily allow-list job | 1, 3 | 600 |

Background jobs: price poll every 30 s (P2), insider sets every 60 minutes (P3), RWA allow-list once a day (P3, at most 300 asset calls a pass).

## The stream

One CoinGecko WebSocket, channel `OnchainPoolStats`, opened by the worker only while it holds the leader lock. It feeds the `stats` message of the live card (buyers, sellers and volume of the last five minutes). It runs only while a card is open, at P3, at 0.1 credit per message ([server-live.md](server-live.md)).

## Priorities and the governor

| P | Used for | Refused by the governor |
| --- | --- | --- |
| P0 | incident attribution | never |
| P1 | user-driven X-Ray, resolve, wallet, quote reference prices | never |
| P2 | live cards, price poll, incident chart, exit saved-estimate | never |
| P3 | Discover, background jobs, prefetch, stats stream | when spending runs more than 5% of the budget ahead of the day's pace (`P3_OFF_AHEAD`) |

Spend is compared with the budget scaled by the time of day. Levels: `ok`; `p3_off` (more than 5% ahead); `p2_poll` (more than 10% ahead, `P2_POLL_AHEAD`); `exhausted` (spend at or above the budget).

- At `p3_off`, `p2_poll` and `exhausted` P3 calls are refused with a `budget` error unless a cached answer exists (a cache read is free).
- P0 to P2 are never refused and always counted. Only the quote route looks at `exhausted`: it answers from cache only, and it caps credits per wallet (600), install (600) and IP (2400) a day ([server-trade.md](server-trade.md)).
- `p2_poll` has no effect of its own.

## Shared daily budget

`CG_DAILY_CREDIT_BUDGET` (default 16 000) is one budget for the api and the worker. The UTC day's spend is kept in Redis per priority, in tenths of a credit (integers, because a stream message costs 0.1). The key expires after 2 days.

- Every HTTP attempt costs one credit: retries, 4xx answers, timeouts and network errors too.
- A process decides from a local view: the last shared total plus its own unsent spend. The hot path never calls Redis. Every 5 s (`CG_SYNC_MS`) one Lua call sends the delta and reads the total, with a 0.5 s timeout.
- Other processes' spend is seen up to 5.5 s late, so a threshold can be passed by about 1 credit per other process at the average pace (about 46 at an assumed 500 calls a minute).
- With Redis down each process counts locally and keeps its delta for later. Spend still unsent at midnight goes to the old day's key.

Exact-once ledger. Each push is a job (process id, sequence number, day, delta). An unanswered job is retried whole with the same number before any newer one. The script applies a job only if its number is above the stored one for that process, so a lost reply, a retry and a late command each count once.

## The wrapper every call passes through

`CgClient.get` (`cg/client.ts`) is the only way the server calls CoinGecko (plain `fetch`, no SDK).

1. No API key: the call fails with a `config` error. Then the governor check by priority; a refusal still serves a cached answer.
2. Cache read in Redis (key from the sorted query, never the API key). A hit older than the caller's own TTL is a miss; a read slower than 500 ms is a miss. Entries live at least 900 s in Redis, and the caller's TTL decides freshness.
3. Single-flight: concurrent calls for one key share one request.
4. Up to 4 attempts. Timeout 4 s per attempt (deep-path sources use 15 s and do not retry a timeout). Retries on 429, 5xx, timeouts and network errors; other 4xx fail at once. Backoff: 250 ms doubling, with jitter; `Retry-After` is honoured up to 10 s.
5. The answer is cached without waiting, so a slow Redis never delays a paid answer.

Lookups of user-supplied mints ask for a negative cache: a 404 is remembered for 60 s and a repeat costs no call.

## Live-API facts

Verified against live API responses (spike S4).
- `liquidity_events` answers 400 for pools of DEXes it does not track (pump.fun, DLMM, DBC, LaunchLab). The worker remembers such a pool until restart and does not ask again.
- The `rwa_stock` preset of `megafilter` filters the quote token: a tokenized stock is the quote side of its pool.
- `rwas/list` has no hint which assets have a Solana token (about 1900 assets). The Solana mint is in `tokens[].platforms.solana` of `rwas/{id}`. The job reads a bounded number of assets per pass and continues from a stored cursor.
- A cold `top_traders` call takes 3 to 10 s, longer than the deep path's 4 s budget, so Discover, resolve and the fast X-Ray prefetch it at P3.
- Streaming trades over the WebSocket cost 126 credits for one five-minute card, so live trades use the REST poll (about 30 calls per card in five minutes) and the stream carries only pool stats.

## Guarantees and known limitations

- The API key is only in a request header, never in a URL, cache key or log line; network error text is replaced with a fixed message.
- P0 to P2 are not a hard stop: spend can pass the budget.
- Quote credit caps do not bound many different addresses. `exit/prepare` and `tx/confirm` still call CoinGecko when the budget is exhausted.
- A process that dies loses its unsent spend (about 1 credit at the average pace); if Redis is down at shutdown, all spend since the outage is lost.
- Devnet is not indexed: devnet watches use chain data only.

## Code and tests

`cg/client.ts` (wrapper, governor), `cg/ttl.ts`. Tests: `cg/client.test.ts`, `cg/governor-shared.test.ts` (shared counter, exact-once, rollover), `cg/cache-read.test.ts`; no test calls CoinGecko.
