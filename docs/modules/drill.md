# Module drill

- Owner: artem (see OWNERS)
- Paths: `tools/drill-capture/`, `drill-packs/`
- Contracts: the drill pack format (manifest.json + raw CoinGecko responses), shared with module `server`
- Related ADRs: ADR-0003

## Purpose

The CLI `drill-capture find | capture | replay`: finds and records real CoinGecko incidents into drill packs
and runs the detector over the recordings. SPEC: §8.3 (899–907), §8.4 (909–914), §12.1 (1037–1049).

## Public API

`pnpm --filter @scry/drill-capture exec tsx src/cli.ts <find|capture|replay> ...` (package README); `drill-packs/<id>/manifest.json` (sha256 of the files).

## Depends on

CoinGecko Pro; the `apps/server` detector (replay runs the same code as on mainnet).

## Notes for contributors

Only raw CoinGecko responses, without edits (the honesty rule of §8.3, hackathon: no fake data).

## Pack requirements for the server (scry-0ow.39)

`apps/server/src/drill/packs.ts` accepts a pack only if:
- `loadPack` reads it without errors (the sha256 of every file matches the manifest); `"synthetic": true` is accepted only with `DRILL_ALLOW_SYNTHETIC=1` (tests, local development; production uses only recordings of real incidents, §8.3);
- it has `liquidity_events` with `kind=remove` and a known reserve share (this needs `pools` with a `reserve_in_usd` snapshot), and the main removal (the largest share) is at least `THRESHOLDS.s1.insiderL3Drop` (15%), with the share rounded down to a whole percent: this way S1 reaches level 3, because the drill authority is registered as an insider; the share from the pack is the share the server removes from the pool;
- `tokens/info` contains `name` and `symbol`, and `pools` contains `data.relationships.dex.data.id`;
- for the "saved per $100" amount, `ohlcv/second` candles around the main removal are needed (at least 5 minutes after it); without them the amount is `null`.
The title (`<name> $<symbol> LP drain`), `sourceSymbol`, `dex` and `incidentDate` (the time of the main removal) come only from these files; nothing is written by hand.

## tools/drill-capture (scry-0ow.68)

- Code: `src/cli.ts` (parseArgs, exit codes), `api.ts` (a wrapper over the server's `CgClient`: no cache, a 300 ms pause between calls, a 20 s timeout), `find.ts`, `capture.ts`, `replay.ts`. The parsers, `loadPack`, `SignalEngine` and `loadDrillPacks` are imported from `apps/server/src`; there are no copies.
- Raw body: `CgGetOptions.raw` in `cg/client.ts` — the client returns a `Buffer` from `arrayBuffer()` (bytes without decoding, a BOM and invalid UTF-8 are preserved; the sha256 is over these bytes), bypassing the cache, including the cache fallback when the governor refuses; retries, credit counting and the timeout are the same. The key is `COINGECKO_API_KEY`; without it `find` and `capture` exit with code 2. The base URL is a client constant (the server config has no variable of its own for it).
- `capture`: the pool, then `ohlcv/second` (aggregate 1, limit 1000, `before_timestamp` going back to the start of the window, `token=<mint>`), `trades/range` (the cursor to the end of the window), `liquidity_events` (all kinds, 50 per page, going back to the start of the window), `info`, `top_holders` (20), `top_traders` (50). At most `--max-pages` (30) pages per endpoint; if the limit is reached and the window is not covered (a cursor remains / the oldest item is still inside the window), `capture` fails: exit code 1, a message with the endpoint and the oldest time reached, and the pack folder is not created. One file per page: `<endpoint>_<n>.json`; `loadPack` joins the pages. The mint is taken from the pool's `relationships` (not wSOL/USDC), otherwise from `--mint`.
- A 10-minute window: at least 7 calls (pool, candles, trades, events, info, holders, traders), usually 8–12 (trade pages).
- Safeguards: `--pool` and `--mint` are checked as base58 addresses (32–44 characters), otherwise code 2; `--out` is required; inside a git repository it refuses without `--allow-repo`; a non-empty `<out>/<slug>` is not overwritten.
- `find`: 2 megafilter lists (trending, `pool_created_hour_max=24`; `sort=h1_trending`) + 2 calls per pool (`liquidity_events kind=remove`, `ohlcv/second` aggregate 30, limit 1000, about 8 h). By default up to 30 pools: up to 62 calls. A series = removals at intervals of up to 5 min; the share = a series removal / (the reserve now + all removals since the start of the series) (additions are not read). The price drop is taken from candle closes over 10 min. A pool on which a call failed (400 for a DEX without events) is skipped and counted.
- `replay`: `loadPack` + `SignalEngine` + `replayPack`; an alarm = level 3, and exit code 0 only with it. The Rug Drill schedule comes from `readOne` in `packs.ts` for this folder (synthetic is allowed; neighbouring packs are not read): currently it has a single step, a removal of `min(share, 80%)` at the 12th second; the pack's recorded removals are printed separately (the offset from the first and the share). The reason a pack is rejected is a warn line from `packs.ts`.
- Not verified on live responses: the order of `liquidity_events` (newest first holds for trades and candles per S4, and is assumed for events); `meta.next_cursor` on `liquidity_events` and `trades/range` is present in the S4 samples; `top_holders`/`top_traders` — the `holders`/`traders` wrappers remain an assumption of `cgshapes.ts`.

## Packs in the repository (scry-0ow.79)

- `drill-packs/ice-20261205/`: ICE / SOL, PumpSwap, a removal of 99% of the liquidity on 2026-12-05 05:29:25Z; window 05:09–05:40Z, 14 raw files + manifest, 1709 events. Captured on 2026-12-13 with the `capture` command outside the repository and copied as a directory without edits (`loadPack` checks the sha256; the test `packs.test.ts` loads all packs the same way as production).
- `replay`: S3 level 3 at 05:09:18Z, S1 level 3 at 05:29:25Z (in the second of the removal); Rug Drill schedule: +12 s, pull 80%.
- Do not publish a "lead time" figure for this pack: in replay the insider set is built from `top_holders`/`top_traders` captured after the incident, and the trades window (`trades/range` from 05:09:00Z) starts 5 s before S3 level 2 (05:09:05Z) and 18 s before level 3, so the window truncates any earlier S3 trigger; the price minimum at 04:55:48Z lies before the trades window, so "lead −810 s" is meaningless. The honest signal of the pack is S1.
- The secret scanner skips `drill-packs/**/*.json` (public addresses in raw responses); there are no keys or headers in the files (checked by patterns, 0 matches).
