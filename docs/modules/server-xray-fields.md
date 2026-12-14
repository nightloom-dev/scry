# server: X-Ray, ADR-0024 token and ticker fields

## Token and ticker (scry-9t0.61)
A new call that fails removes only its own field. The quick X-Ray (overlay, resolve) gets no new calls or fields.
- Token, deep (`xray/flow.ts`). `token.price1h`: minute candles of the top pool (`pools/{pool}/ohlcv/minute`, `token=<mint>`, USD, `CG_TTL.ohlcvMinute`), closes over the last hour, ascending, ≤60; no candles: no field. `liveFlow`: from the same `tokens/{mint}/trades` call that R06/R12 read (it now runs even without a creator address, but only once). The side of a trade is determined by the token (received = buy), not by `kind`; `amountSol` only if the other side is wSOL; `buyShare` = USD of buys / USD of all trades that have an amount, the list holds the 20 newest. `null`: there are no trades; no field: the read failed or no row can be shown.
- Ticker: `level` is the level of the newest stored verdict of the mint not older than an hour (`recentLevels`, one query for all, `TICKER_NOTE`), otherwise `null`; without a database, or if the read fails, there is no field. `note`: `note.ticker_listed`, `note.ticker_original`, `note.ticker_clone_new` `{hours}` (a clone younger than 72 h; hours are rounded but not below 1: "first pool 1 h ago", not 0), `note.ticker_clone`; it is not given when the ranking is ambiguous.
- Calls: a deep request for a healthy token makes 13 (12 + the candles); the ticker makes no new call. The token response has no `sources` list, and the candles are not listed in it.
- Thresholds and windows: `FLOW`, `TICKER_NOTE`, `RWA_VERDICT` in `rules.config.ts`.

## RWA (scry-9t0.61)
- `verdict` (`rwa.verdict.ts`): the most liquid Solana token. 100; premium/discount to the aggregated price ≥15% -65, ≥5% -25; no pool -40, reserve <5000 USD -40, <50000 -25. The headline follows the larger penalty: `headline.rwa_premium` `{pct}`, `_no_pool`, `_thin_liquidity` `{usd}`, otherwise `_clean`. Level CLEAN is returned only if both inputs are known (the premium is computed; pool: a reserve or a known "no pool"), otherwise `null`; CAUTION/DANGER on a known input remain. `null` also without a Solana token. Thresholds: `RWA_VERDICT`.
- `change24hPct`: `price_change_percentage_24h`, otherwise the chart (a point 23-25 h ago), otherwise `null`.
- `personal`: only with `?wallet=` and a session JWT of the same wallet (`opts.wallet`, as on the deep route, SPEC 4.6 item 3), otherwise there is no call and no field; one balances call, tokens of the asset with an amount >0; `[]` none; `null` failed.
- `liveFlow`: the top pool of the most liquid token, one `pools/{pool}/trades` call after `tokens/multi` (the cache key and `CG_TTL.poolTradesLive` as for the live poller). Parsing: `parseLiveTrades` in `xray/flow.ts`. `null`: no pool or no trades; no field: the read failed or the pool is unknown.
- Calls: 5 (4 + the pool trades), one more with `wallet`. `sources` gains the pool trades and the balances, only if the call succeeded.
- Rule of the deep route (`xray/deep.ts`, scry-9t0.93): a started promise gets its handler at the moment it is started (`started`), not where it is read later. Before reading the results the route waits for the session check; a fast CoinGecko refusal (no key, credit budget exhausted) without a handler would be an unhandled rejection, that is, a process crash. The same technique applies to any `void`/stored promise in `apps/server/src`.

## Response-shape tests and shared fixtures
- Key comparison with the shared fixture (`expectKeys` in `xray/testkit.ts`; deep, rwa, ticker, wallet): every key of the fixture is in the response, and an extra response key is allowed only from the ADR-0024 list; an unknown extra key and a missing fixture key fail the test. So the ADR-0024 fields can be moved into `packages/shared` without editing the tests.
- The shape test feeds the server data so that the fields arrive: deep gets the token trades (`liveFlow`) and candles (`price1h`), rwa gets the top-pool trades (`liveFlow`) and a wallet with a JWT (`personal`).
- Fields that need a database may be absent in the shape test: ticker `level` (checked in `adr0024.test.ts` with Postgres), wallet `fundedBy`.
