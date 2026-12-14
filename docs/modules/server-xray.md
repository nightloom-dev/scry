# server: X-Ray

X-Ray answers one question for a token, a ticker, a tokenized stock or a wallet: how risky is it? The answer is a verdict with a level (`CLEAN`, `CAUTION`, `DANGER`), a score and facts, each with its source document. Data: CoinGecko ([server-coingecko.md](server-coingecko.md)), the mint account over RPC, Crowd Radar votes and the Discover feed.

## Fast and deep

| | Fast `GET /v1/xray/token/:mint` | Deep `.../deep` |
| --- | --- | --- |
| Budget | `FAST_PATH_BUDGET_MS` 2 s | `DEEP_PATH_BUDGET_MS` 4 s |
| Reads | token info, token with top pools, RWA allow-list, radar votes, the Discover LP flag (cache) | up to 21 CoinGecko calls on a cold token, mint account over RPC, radar votes |
| Rules | R01-R03, R07 (from the LP flag), R19-R22 | all of them (`r2`) |
| Late source | failed | runs on up to `DEEP_SOURCE_TIMEOUT_MS` 15 s, lands in the cache |
| Client gets | `partial: true` always (provisional) | `partial` only if a source or rule failed |

A request during a late call joins it, so the next deep is complete. The fast route, the overlay and the first `DISCOVER_PREFETCH_MAX` 5 Discover cards start the slow `top_traders` call ahead (3-10 s cold).

CoinGecko calls per answer: fast 2; deep up to 21 (+2 news and insights, +2 with `?wallet=`, up to +2 range pages); wallet 4, or 7 with a token and post time, +1 with `viewer`; RWA 5, +1 with a wallet.

## When a verdict is partial

`partial` is true when the market document is missing, a source failed or was late, or a rule could not run. It is not set by:
- `is_honeypot = unknown` (CoinGecko's usual "no data"): R03 stays silent, the verdict is complete. A missing or odd value skips R03 on deep.
- News, insights and `personal`: they never change it. `personal` needs `?wallet=` equal to the session JWT's wallet, else no call and it is `null` (RWA: absent).
- Established tokens (CoinGecko coin id, `gt_verified`, market cap at least `ESTABLISHED.minMarketCapUsd` 50M): facts of `ESTABLISHED.softRules` (R01, R02, R04, R09, R12, R15, R16, R17) are recorded as `info` without penalty, and a skip or failed source that serves only them (R05 and R06 too when no creator is on record) is logged but not partial.
- A small R14 sample (under `RULE.R14.minTraders` 20): decided, not skipped.

The app shows fast, requests deep, and re-polls deep up to twice, 8 s apart, while it is partial. A verdict still partial after that is shown as "Some data is missing".

## Rules

Score = 100 minus penalties (`rules.config.ts`). `DANGER`: any critical fact or score under `LEVEL_DANGER_BELOW` 40. `CAUTION`: score under `LEVEL_CAUTION_BELOW` 70 or any warn. A critical fact costs `PENALTY.critical` 65.

| Rule | Reads | Effect |
| --- | --- | --- |
| R01 | mint authority (fast: CoinGecko field; deep: mint account) | warn -25 |
| R02, R03 | freeze authority; honeypot flag | critical |
| R04 | top-10 holders, pools excluded by label | -20 at 50%, -10 at 30% |
| R05 | creator holding | -15 above 10%, -7 above 5% |
| R06 | creator sells in 30 min | critical above 20% of sold plus held |
| R07 | LP removal in 1 h | critical at 20%, warn -15 at 10% (see Liquidity) |
| R08-R10 | locked share under 50%; pool age under 1 h, 24 h; reserve under 10k, 50k | -10; -10, -5; -15, -5 |
| R11 | clone of a larger canonical token | critical; ambiguous = info |
| R12, R13 | 3 of top 5 traders sold 80%; price up over 30%, holders falling | -20, -15 |
| R14 | sellers at least 2.5x buyers, net outflow, 20+ traders in 5 min | -10 |
| R15, R16 | GT score under 50; creator launched 3+ tokens | -10, -20 |
| R17 | Token-2022 pause, permanent delegate, transfer hook or fee, non-transferable; not for allow-listed RWA | critical |
| R18 | first 2 slots of the pool hold 20%+ of supply | -15 |
| R19 | Crowd Radar: 10+ votes (`R19_MIN_VOTES`), 70% danger (`R19_DANGER_SHARE`) | warn -10 (`R19_PTS`) |
| R20-R22 | listed and verified (positive); launchpad (info); market names no pool | critical for R22 |

R18 reads `trades/range` for the first `RANGE_WINDOW_SEC` 10 s of the pool: usually 1 page, at most `RANGE_MAX_PAGES` 3, else the source failed. A first buy later than that reads as no bundle, not partial.

R19 counts real-SGT votes only. `radar/exclude.ts` removes the creator and the insider set from the summary, flag confirmation and tips. `POST /v1/radar/votes` checks the creator within `CREATOR_CHECK_MS` 1.5 s and stores a creator's vote unweighted; if token info is late, only the insider set (tokens under watch) filters it. The overlay (`/v1/resolve/quick`) has no `partial` field: a CLEAN level still waiting for the radar at `QUICK_MARGIN_MS` 50 ms before its deadline becomes `level: null` (grey chip).

## Liquidity facts

- Deep R07 reads the pool's `liquidity_events` (1 h); share = removed / (reserve + removed).
- Fast R07 reads the record that the Discover `lp_dumps` feed writes for each mint it shows (`xray/lpflag.ts`, kept `LP_WINDOW_SEC` 1 h, no credits). Level and percentage come from the feed: 40%+ (`LP_DANGER_PCT`) critical, 20-39% (`LP_MIN_PCT`) warn.
- Limits: R07 covers only PumpSwap and DAMM v2 pools: deep reads only such a top pool (else no R07, not partial), fast only the feed's top `LP_POOLS` 20 trending ones. Fast and deep use different thresholds, so a token can read CAUTION on fast and DANGER on deep.

## Storage, hash, sanitising

- Token routes (fast, deep) upsert the verdict into `xray_verdicts` by `hash`; `verdict.id` is the row id. The hash is sha256 of the canonical JSON of the verdict without `id`, R19 fact included. `personal`, `radar` and view records are outside the hash. Ticker, wallet and RWA verdicts are not stored.
- On a write error, a `STORE_BUDGET_MS` 1.5 s timeout or no database, the answer is 200 with id `v_<8 chars of the mint>`.
- News and insights (deep, listed coins, 10 min cache) give info facts `N01`, `N02`, inside the hash. Text is cleaned where it enters (`xray/extras.ts`): control, bidi and zero-width characters and angle brackets removed; title at most `NEWS_TITLE_MAX` 140 and source `NEWS_SOURCE_MAX` 60 code points. A link must be `https:`, at most 2,000 characters, with an ASCII host and no userinfo, control or bidi characters, quotes, spaces, `<>` or backslash; otherwise only the link is dropped.

## Wallet, ticker, RWA

- Wallet: 30 days of swaps and transfers (one page each); a failed read removes only its fields. Swap legs are removed from transfer rules, so `fundedBy` (oldest incoming SOL in the window; a dormant wallet topped up looks freshly funded; `deployer` or `unknown`) and the free-token penalty need a full page of swaps. `pnl30d` is `null` when the page is truncated, a swap is token-to-token or unreadable, or a sale exceeds the window's buys. `rugDeployerTransfers` is a lower bound on a truncated page. CLEAN needs complete inputs; CAUTION and DANGER stand on partial data.
- Ticker: `level` is the newest stored verdict of the mint, at most 1 h old (`TICKER_NOTE`), else `null`.
- RWA verdict: the most liquid Solana token; premium to the aggregate 15% -65, 5% -25; no pool -40; reserve under 5k -40, 50k -25 (`RWA_VERDICT`). CLEAN needs a known premium and pool.

## Limits

Per-install caps (`XRAY_CAPS` 120/min and 1500/h, `DEEP_CAPS` 30 and 300), the 60 s cache for unknown mints, fail-open behaviour, the mint memo and field details: [server-xray-limit.md](server-xray-limit.md). Votes per SGT: `VOTES_PER_SGT_HOUR` 30.

## Guarantees and limitations

- A failed source removes only its rules or fields; the answer stays 200 unless the main document (token info, wallet PnL, RWA asset) fails.
- Third-party text is cleaned; the hash covers what the user saw. Logs name sources and codes, never a wallet address.
- Limitations: a late call can be cut at shutdown (the api does not drain).
- `token_stats` field names are not confirmed by a live response.

Code: `apps/server/src/xray/` (`sink.ts`, `deep.ts`, `store.ts`), `radar/`. Tests beside it: `sink`, `deep`, `deep-late`, `store`, `lp-flag`, `crowd`.
