# server: X-Ray limits, caches and field details

The APK and the repository are public, so anyone with an install token could send random mints and burn CoinGecko credits. Two mechanisms bound that.

## Unknown-mint cache

A 404 from CoinGecko is remembered `CG_NEGATIVE_TTL_SEC` = 60 s (`cg/ttl.ts`, option `negativeTtlSec` of `cg/client.ts`). A repeat call in the window throws the same 404 without a paid request, and the client gets `404 token_not_found`. A fresh positive cache entry wins. It is on for the fast and deep X-Ray (including the first deep calls, which start before the info 404 is known), the Discover clean-gainers check and the buy check. It is off for `resolve` and the radar creator check. The write is not awaited; a slow or broken cache reads as a miss; 500 and other errors are not remembered. A new listing is picked up within a minute.

## Mint account memo

The deep X-Ray reads the mint account over RPC through `xray/mint-memo.ts`: concurrent requests share one call, which runs up to `DEEP_SOURCE_TIMEOUT_MS` 15 s and is tried once more after a failure. A good answer is kept `MINT_MEMO_TTL_MS` 60 s, at most 500 mints; a failure or a missing account is never kept, so a just-created mint shows up on the next request.

## Install limits

`installLimited` in `xray/limit.ts`, wired in `api/app.ts` after the install-token check. A fixed window in Redis per install token (hashed) and per name: the minute counter first, then the hour counter; a refused request is not counted by the later one. Answer: `429 rate_limited` with `Retry-After`. The deep route is limited twice, by `xray` and then by `xray-deep`. A cached answer counts like a paid one. There are no counters for 404 answers: they would miss dropped connections and parallel requests and would limit only honest users.

| Routes | Name | Per minute | Per hour |
| --- | --- | --- | --- |
| the five X-Ray routes | `xray` (`XRAY_CAPS`) | 120 | 1500 |
| `GET /v1/xray/token/:mint/deep` | `xray-deep` (`DEEP_CAPS`) | 30 | 300 |
| `POST /v1/resolve` | `resolve` (`RESOLVE_CAPS`) | 20 | 200 |
| `POST /v1/resolve/quick` | `resolve-quick` (`RESOLVE_QUICK_CAPS`) | 30 | 300 |
| `GET /v1/discover` | `discover` | 60 | 600 |
| `GET /v1/radar/token/:mint` | `radar-token` | 120 | 1500 |
| `POST /v1/rpc/:cluster` | `rpc` | 300 | 6000 |
| `GET /v1/auth/siws/challenge` | `siws-challenge` | 10 | 60 |
| `POST /v1/devices` | `devices` | 30 | 300 |
| `POST /v1/incidents/:id/ack` | `ack` | 20 | 200 |

The last six rows (`ROUTE_CAPS`) spend few or no paid calls; they stop one token from hammering Postgres, Helius or sign-in. `POST /v1/auth/install` has its own limit of 30 per hour per client IP (`TRUST_PROXY` decides what the IP is): a token can be minted freely, but not faster than that.

Normal use of the last six: Discover is five filters, each cached 5 min by the client with up to 3 retries (about 5 requests in a cold minute, about 20 when the feed fails). The app does not call `radar-token` (radar data comes inside X-Ray answers); its cap equals the X-Ray cap. The RPC proxy serves only the positions list (2 `getTokenAccountsByOwner` calls per fetch, cached a minute and refetched after a buy, arm, exit or network switch; trades do not pass through it). The SIWS challenge is one per Connect tap or network switch; devices one per app start, push-token rotation or sensitivity tap; ack comes from the native alarm, at most 2 per ring and 3 rings per incident. These last three are not retried.

Basis: a token card is one fast, one deep and up to two deep re-polls (8 s apart, while partial and open), plus a ticker call for a clone, and React Query retries a failure three times. The positions list fires up to 20 fast requests at once, each retried once (40 per opening). The assistant calls `resolve/quick` on each screen read with two or more entities, and the overlay calls `resolve` once per launch. The caps are about three times the burstiest honest use. The app does not read `Retry-After`: a 429 goes to the general retry, and native chips turn grey on any error.

## Redis down: open

These routes do not otherwise depend on the auth Redis, so a counter error logs one warning per limit layer and the request is served. The limiters for quotes, votes, tips and install stay fail-closed.

## Response field details

- Deep token: `price1h` is up to 60 minute closes of the top pool over the last hour, absent if none. `liveFlow` comes from the same `tokens/{mint}/trades` call as R06: the side is read from the token, `amountSol` only against wSOL, the 20 newest trades; `null` with no trades, absent if the read failed or no trade can be shown.
- RWA: `change24hPct` is `price_change_percentage_24h`, else the change against a chart point 23-25 h before the newest, else `null`. `liveFlow` is one `pools/{pool}/trades` call for the most liquid token: `null` without a pool or trades, absent if the read failed. `verdict` is `null` without a Solana token.
- Ticker: `note` is `note.ticker_listed` or `note.ticker_original` for the original, `note.ticker_clone_new` (`{hours}`, a clone under 72 h, at least 1) or `note.ticker_clone`; absent when the ranking is ambiguous. `level` is absent without a database or when its read fails.
- Wallet: `recentTrades` are the 10 newest swaps. `pnl30d` is also `null` when, for a sold token, the PnL document shows more bought than the window or lacks the token. `rugDeployerTransfers` counts transfers with creators of tokens with a level-3 SCRY incident; 0 on a truncated page is `null`. `pastCalls` counts the mints this wallet was looked up for with a buy before the post (`wallet_calls`), `null` without balances. `viewer.sharedTokens` leaves out SOL, USDC and USDT. The dump penalty needs a buy before the post.

## Other behaviour

- Without a database the token X-Ray answers carry `radar: null`, R19 is not evaluated and the verdict is not partial; nothing is stored or recorded.
- A news or insights document without a usable item (tokenized stocks) is "nothing to show", not a failure; only a body that is not a document fails.
- An established token keeps a complete verdict when the price document arrives without the 24 h change (CoinGecko sends a null price and an empty change for USDC): R13 cannot fire there. A failed price or holders-chart source is still partial.
- A token on the quote side of its top pool (USDC or wSOL in another token's pool; `isQuoteSide` in `xray/parse.ts`): R14 is not evaluated and `trades/range` (R18) is not requested, because both read the base token's trades; the verdict is not partial for that. For an established token on the quote side no pool rule runs (R07 to R10, R14) and a failed pool source is not a gap; R06 still runs, it reads the token's own trades. A market document that does not name the base token is read as before.
- Log: one info line `xray sources` per request that is partial or had a failure or a skip: `{route, partial, failed: [{source, code}], skipped, by}`. `by` names what marked the verdict partial (rule ids, or the reason when a skip names no rule); a failed market document shows only in `failed`. Names and codes only.
- View records are written after the answer and never delay it; at most `MAX_PENDING_VIEWS` 50 writes are pending per process, more are dropped. An SGT claim older than `SGT_RECHECK_MS` 24 h counts as unweighted.

Code: `xray/limit.ts`, `cg/client.ts`, `xray/mint-memo.ts`, `xray/views.ts`, `xray/sink.ts`. Tests: `limit.test.ts`, `sources-log.test.ts`.
