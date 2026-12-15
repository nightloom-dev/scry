# server: Discover and RWA

`GET /v1/discover?filter=...` returns one of five feeds. The RWA allow-list is a table the worker fills so that X-Ray can tell a tokenized stock from a memecoin. Parsers were checked against live CoinGecko responses.

## Discover feeds

One cached answer per filter, shared by all users, single flight on a miss (`discover/routes.ts`). All feeds use priority 3 (`DISCOVER_PRIORITY`), `DISCOVER_LIMIT` = 20 items, and the megafilter request always carries `include=base_token,quote_token,dex`; without it the answer has no names or logos. Constants: `discover/discover.config.ts`.

| Filter | Source and filter | Cache |
| --- | --- | --- |
| `fresh` | megafilter, PumpSwap and DAMM v2, pools under `FRESH_MAX_AGE_HOURS` 24, `h1_trending`, `good_gt_score` | 5 min |
| `clean_gainers` | megafilter by 24 h gain, reserve ≥ `GAINERS_MIN_RESERVE_USD` 50,000, volume ≥ `GAINERS_MIN_VOLUME_24H_USD` 100,000, gain ≤ `GAINERS_MAX_CHANGE_24H_PCT` 1,000; the top `GAINERS_CANDIDATES` 5 get the fast X-Ray verdict (2 calls each); only a CLEAN, non-partial verdict is listed | 15 min |
| `lp_dumps` | top `LP_POOLS` 20 trending pools, one `liquidity_events` call each; removals in `LP_WINDOW_SEC` 1 h, listed from `LP_MIN_PCT` 20, DANGER from `LP_DANGER_PCT` 40, else CAUTION | 15 min |
| `stocks` | megafilter with `quote_token_preset=rwa_stock`, by 24 h volume | 15 min |
| `radar` | Postgres: most checked and voted mints of the last one to two hours (`RADAR_WINDOW_SEC`, hour buckets); at least `RADAR_MIN_ACTIVITY` 1; then `tokens/multi` and `token_price` for up to 50 mints | 15 min |

- **Stocks are the quote side.** The preset filters the quote token, so the stock is the quote token of each pool and the base is usually a memecoin. `parsePools(doc, valid, 'quote')` reads the quote token and `quote_token_price_usd`; the feed decides the side, not a mint list. `change24hPct` is `null`: the pool's 24 h change belongs to the base token. A stock in several pools is shown once, with its largest-reserve pool.
- **Clean gainers and R19.** Crowd Radar votes of all candidates are one query (`radarVotes`). A token flagged by R19 is not CLEAN and stays out. A failed or late read makes every verdict partial, so the feed is incomplete.
- **Incomplete feeds** (a source failed or was late) are cached `INCOMPLETE_FEED_TTL_SEC` 60 s, so a degraded source is retried at most once a minute. A token flagged after a complete feed was built leaves it within 15 minutes; there is no invalidation.
- **LP flag.** Each card `lp_dumps` shows is also written per mint for `LP_WINDOW_SEC`, so the fast verdicts (X-Ray route, buy check, overlay chip) read it as R07 ([server-xray.md](server-xray.md)).
- **Views** (radar counts): one `xray_views` row per viewer, mint and hour; key: fresh SGT, else `unweighted:` wallet, else an install-token hash, never the token.
- The Discover route answers 503 `unavailable` when the database fails and 502 or 503 when CoinGecko fails.

## Flag confirmation (Crowd Radar)

`confirmFlags` (`radar/confirm.ts`) runs on the worker leader every `CONFIRM_INTERVAL_MS` 15 min. An open flag is a `danger` vote of a real SGT, not yet confirmed, younger than `CONFIRM_WINDOW_MS` 24 h. A pass reads the tokens of open flags, newest first, at most `CONFIRM_MAX_MINTS` 120 (`ceil(tokens / 50)` `tokens/multi` calls at priority 3). The vote stores a baseline (price, liquidity) when cast; if that read failed, the job's first read becomes the baseline. A repeated vote resets the baseline and the window.

A flag is confirmed when the price fell `CONFIRM_PRICE_FALL_PCT` 70% from the baseline, or when `CONFIRM_LIQUIDITY_LOSS_PCT` 30% of liquidity left beyond what the price explains: `10000 * r1^2 * p0 <= 70^2 * r0^2 * p1` (r = token USD reserve, p = price; a constant-product reserve moves with the square root of price). The liquidity rule is skipped for a zero or unknown price. Creator and insider flags are never confirmed. `votes.id` is the public flag id; the radar summary lists up to 5 latest confirmed.

## RWA allow-list job

`worker/rwa-job.ts` fills table `rwa_mints` (`mint`, `rwa_id`, `issuer_id`, `symbol`, `updated_at`). Source: `rwas/list` (about 1,900 assets, no mints) and `rwas/{id}` per asset. The Solana mint is `tokens[].platforms.solana`, the issuer `issuer_details.id` (else `name`, else `unknown`), the symbol upper-cased with HTML entities decoded. Calls go through `CgClient` at priority 3, TTL `CG_TTL.rwa` 600 s, with the same request as the RWA screen (shared cache). Only the leader runs it.

- **Budget.** A full walk is about 1,900 calls, too many for the shared daily budget. One pass reads at most `RWA_MAX_ASSET_CALLS` 300 assets, and during the first cycle `RWA_CATCHUP_ASSET_CALLS` 60 (about 360 calls an hour at a 10 minute interval), so the job never outruns the governor's pace and never switches priority 3 off for Discover.
- **Cursor.** Assets go in ascending id order. The last id read, the cycle start, a `full` mark and the hinted ids are kept in Redis, and the next pass continues from there.
- **Schedule.** Until the first cycle is complete (empty table, or a cursor without `full`), a pass runs every `RWA_CATCHUP_INTERVAL_MS` 10 min (about 5.5 hours in all). After that, every `RWA_REFRESH_MS` 24 h, so a refresh cycle takes about a week. After a restart, a non-empty table without a cursor waits 24 h for its first pass. A failure in catch-up retries in 10 minutes; a pass that throws after a `full` cursor was loaded retries in 24 h, so a dead database does not burn credits. Two passes never overlap; a stopped pass makes no new calls and writes what it has.
- **Hint.** During the first cycle a pass first reads up to `RWA_HINT_MAX` 20 assets whose symbol matches a token of the `stocks` feed (from the cache or one call; `TSLAx` matches `TSLA`). It only changes the reading order: a mint enters the list only if `rwas/{id}` confirms it. So a feed stock is listed after the first pass, not after hours.
- **Errors.** A 4xx (not 429) or a body without a `tokens` array skips that asset and refreshes its rows. 5xx, timeout, network error, 429 and a budget refusal stop the pass at that asset. A body without a Solana token is a genuine "no token".
- **Write and delete.** One upsert per batch in one transaction. Rows not refreshed in a cycle are deleted only when the pass reached the end of the list with every call successful and the cycle found at least one mint; otherwise nothing is deleted.
- **Log.** One info line per pass `{assets, upserted, deleted, skipped, calls, refused}`, no bodies. While the first cycle is incomplete a warning says why a not-yet-listed stock reads as an ordinary token (R01 and R02 red). If X-Ray cannot read the allow-list, a stock also reads as an ordinary token, and the verdict is partial.

`backing` and `redeemable` of the RWA X-Ray answer are always `null`: the `rwas/{id}` response has no such fields, so the app shows no such block.

## Guarantees and limitations

- `clean_gainers` lists only CLEAN, non-partial verdicts without an R19 flag.
- An incomplete feed (a sub-source failed or was late) lives 60 s and still answers 200 with what arrived.
- `clean_gainers` verdicts do not read the LP flag (R07), so a token on the `lp_dumps` feed can still be listed.
- Radar counts never expose wallets or SGT mints.
- The allow-list is only ever written from `rwas/{id}` answers, never from a feed.
- The `lp_dumps` feed does not include the detector's own incidents; only CoinGecko `liquidity_events` of the top 20 trending pools.
- Flag confirmation is approximate for pools whose value moves linearly with price and for moves of the quote asset's USD price.
- A full RWA cycle takes about a week; until the first one completes, a stock may read as an ordinary token.

Code: `apps/server/src/discover/`, `radar/confirm.ts`, `worker/rwa-job.ts`, `xray/rwa.ts`. Tests: `discover.test.ts`, `store.test.ts`, `confirm.test.ts`, `rwa-job.test.ts`, `rwa-log.test.ts`.
