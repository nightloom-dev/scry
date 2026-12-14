# server: Discover and RWA, live CoinGecko responses

The parsers were checked against live responses (spike S4, `docs/spikes/S4.md`).

- Megafilter (all Discover feeds): the request always carries `include=base_token,quote_token,dex`. Without it the response has no `included`, and cards have no name and no logo.
- The `stocks` feed (`quote_token_preset=rwa_stock`): the stock is the QUOTE token of the pool, and the base is usually a memecoin. In `cg/parse.ts`, `parsePools(doc, valid, side)` reads `side='quote'` for `stocks` (decided by the feed, not by a list of mints). The card price is `quote_token_price_usd`; `change24hPct` there is `null`: the pool's 24-hour change belongs to the base token, and the stock has none of its own in this response.
- The other feeds read the base token.
- `ENRICH_MAX_MINTS` = 50 (the live limit of `tokens/multi`; 80 addresses give 400). `MULTI_BATCH` in `xray/rules.config.ts` is 50.
- RWA, `xray/rwa.ts`: the token issuer comes from `issuer_details.name`, otherwise `issuer_details.id`, otherwise empty. The chart is read from `tokenized_prices` (not `prices`). The Solana address is `platforms.solana` (checked against a live response).
- Fields absent from the live response: `change24hPct` on a stock card (see above).
- Clean gainers and R19 (scry-9t0.52): `store.radarVotes` (an optional method of `DiscoverStore`; in production `pgStore` -> `radarVotes`) reads the votes of all candidates in one read. A token flagged by R19 is not CLEAN and does not enter the feed. With no method (no database), R19 is not evaluated. A failed or late read (`FAST_PATH_BUDGET_MS`) gives `failed` for every candidate, so the verdict is partial and the feed is incomplete and cached for `INCOMPLETE_FEED_TTL_SEC` (60 s, not "uncached"). A complete feed lives 15 minutes: a token flagged after the feed was built leaves the cached feed within <= 15 minutes; there is no invalidation.

## Flag confirmation (Crowd Radar)
- `confirmFlags` (`radar/confirm.ts`) runs on the leader every `CONFIRM_INTERVAL_MS` (15 min). An open flag is a `danger` vote of a real SGT that is not confirmed and younger than 24 h. A pass takes the tokens of open flags, new flags first, at most `CONFIRM_MAX_MINTS` = 120. The vote stores a baseline (`price_at_vote`, `liquidity_at_vote`) from an uncached read; if that failed, the job's first read becomes the baseline.
- A flag is confirmed when the price fell 70% or more from the vote price, or when 30% or more of the liquidity was withdrawn beyond what the price explains: `10000*r1^2*p0 <= 70^2*r0^2*p1` (r = token USD reserve, p = price; in a constant-product pool a reserve moves as sqrt(price)). The liquidity rule is skipped for a zero or unknown price. This deviates from the spec (no `liquidity_events` table). Known inaccuracies: pools whose value moves linearly with price, and moves of the quote asset's USD price. Cost of a pass: `ceil(tokens/50)` `tokens/multi` calls at P3.
- `votes.id` is the public flag id; `savingFlagIds` in the radar summary holds up to the 5 latest confirmed.
- A repeated vote resets the baseline and the 24 h window.
