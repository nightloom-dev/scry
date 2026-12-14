# server: install limits and the 404 cache (scry-9t0.107)

The APK and the repository are public, so anyone with an install token could send random mints and burn CoinGecko credits: a mint unknown to CoinGecko cost paid requests on every call (404s were not cached), and `resolve` and `resolve/quick` (up to 8 paid calls per request) had no install limit at all.

**Negative cache.** `CgGetOptions.negativeTtlSec` (`cg/client.ts`): a 404 answer is remembered in the same CoinGecko client cache under the key `<request key>#404`, lifetime `CG_NEGATIVE_TTL_SEC` = 60 s (`cg/ttl.ts`). A repeat call within the window throws the same `CgError` (`http`, status 404) without a paid request, and the client gets the usual `404 token_not_found`. A fresh positive cache entry wins over `#404` (the positive one is read first). Enabled: in `fastRequests` (`xray/token.ts`: quick X-Ray, deep) and in `fetchFastSources`, which is shared, so `discover/filters.ts` and `trade/routes.ts` (the buy check) get it too; in the `get` helper of the deep route (`xray/deep.ts`), so that a repeated deep for an unknown mint does not pay for `token_price`, `top_holders`, `top_traders`, `holders_chart` either, which start before the 404 from `info` is known. Not enabled in `resolve` and `radar/exclude.ts`. The write is not awaited; a slow or broken cache reads as a miss; 500 and other errors are not remembered. A token listing is picked up within a minute at most.

**Install limits** (`xray/limit.ts`, `installLimited(redis, name, ceilings, guard)`, wired in `api/app.ts` after the install token check). The same mechanism as the quote limit: a window in Redis (`windowHit`), key `<prefix>rl:<name>-min|<name>:<token hash>`, answer `429 rate_limited` with `Retry-After`. The minute counter is counted first; a refusing counter does not touch the following ones. Different names give separate counters; the deep route is limited twice: first by the shared `xray`, then by its own `xray-deep`.

| Routes | Name | Per minute | Per hour |
| --- | --- | --- | --- |
| all five X-Ray (token, deep, ticker, wallet, rwa) | `xray` | 120 | 1500 |
| `GET /v1/xray/token/:mint/deep` (on top of the shared one) | `xray-deep` | 30 | 300 |
| `POST /v1/resolve` | `resolve` | 20 | 200 |
| `POST /v1/resolve/quick` | `resolve-quick` | 30 | 300 |
| `GET /v1/discover` | `discover` | 60 | 600 |
| `GET /v1/radar/token/:mint` | `radar-token` | 120 | 1500 |
| `POST /v1/rpc/:cluster` | `rpc` | 300 | 6000 |
| `GET /v1/auth/siws/challenge` | `siws-challenge` | 10 | 60 |
| `POST /v1/devices` | `devices` | 30 | 300 |
| `POST /v1/incidents/:id/ack` | `ack` | 20 | 200 |

There are no separate counters for 404 answers: a client that dropped the connection before the answer would not be counted, parallel requests would slip through, and such counters would limit only honest users. A cached answer is counted the same as a paid one.

Basis (`apps/mobile`): a token card is a quick + deep + up to 2 deep re-polls (while the verdict is partial, every 8 s, while the card is open) + the clone ticker, and React Query retries a failure 3 times; the positions list is up to 20 quick requests at once, each with one retry: 20 × (1 + 1) = 40 per opening. The assistant calls `resolve/quick` on every screen read that found two or more entities (a native request with a 1 s timeout, which does not stop the server's work), and the overlay calls `resolve` once per launch with one retry. The ceilings are about three times the burstiest honest usage. The mobile app does not handle 429 separately: the error goes to the general React Query retry (`Retry-After` is not read), and the native chips are grey on any error.

The last six rows (`ROUTE_CAPS`) spend few or no paid calls; they stop one token from hammering Postgres, Helius or the sign-in. Normal use: discover is five filters cached 5 minutes by the client with up to 3 retries (about 5 requests in a cold minute, about 20 when the feed fails); the app does not call `radar-token` (radar data arrives inside the X-Ray answers), its cap equals the X-Ray cap; the RPC proxy serves only the positions list (2 `getTokenAccountsByOwner` calls per fetch, cached a minute, again after a buy, arm, exit or network switch; trades do not pass through it); the SIWS challenge is one per Connect tap or network switch; devices is one per app start, push-token rotation or sensitivity tap; ack comes from the native alarm, at most 2 per ring and 3 rings per incident. The last three are not retried. `POST /v1/auth/install` is limited separately, 30 per hour per client IP (`req.ip`, so `TRUST_PROXY` decides what it is); that is the only per-IP counter these routes need, since a token can be minted freely but not faster than that.

**Redis unavailable: open.** These routes do not otherwise depend on the auth Redis; a counter error writes a warning (`request limiter: redis failed, serving`, one per limit layer: deep has two) and the request is served. The limiters for quotes, votes, tips and install stay fail-closed. Not limited: many installations (creation is 30 per hour per IP).
