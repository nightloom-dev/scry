# Module drill

- Owner: artem (see OWNERS)
- Paths: `tools/drill-capture/`, `drill-packs/`
- Contracts: the drill pack format (manifest.json + raw CoinGecko responses), shared with module `server`
- Related ADRs: ADR-0003

## Purpose

The CLI `drill-capture find | capture | replay` finds and records real CoinGecko incidents into drill packs and runs the detector over the recordings. SPEC: 8.3, 8.4, 12.1. The server side is in [server-drill.md](server-drill.md).

## Public API

`pnpm --filter @scry/drill-capture exec tsx src/cli.ts <find|capture|replay> ...` (see `tools/drill-capture/README.md`); `drill-packs/<id>/manifest.json` (sha256 of every file).

## Depends on

CoinGecko Pro; the `apps/server` detector (replay runs the same code as on mainnet).

## Rule for packs

A pack holds only raw CoinGecko responses, without edits (SPEC 8.3: no fake data).

## Pack requirements for the server

`apps/server/src/drill/packs.ts` accepts a pack only if:
- `loadPack` reads it without errors (the sha256 of every file matches the manifest). `"synthetic": true` is accepted only with `DRILL_ALLOW_SYNTHETIC=1` (tests, local development); production uses only recordings of real incidents.
- It has `liquidity_events` with `kind=remove` and a known reserve share (this needs `pools` with a `reserve_in_usd` snapshot). The main removal (the largest share) is at least `THRESHOLDS.s1.insiderL3Drop` (15%), with the share rounded down to a whole percent. The drill authority is registered as an insider, so S1 then reaches level 3. This share is what the server removes from the pool, capped at 80%.
- `tokens/info` contains `name` and `symbol`, and `pools` contains `data.relationships.dex.data.id`.
- For the "saved per $100" amount, `ohlcv/second` candles around the main removal are needed, at least 5 minutes after it. Without them the amount is `null`.

The title (`<name> $<symbol> LP drain`), `sourceSymbol`, `dex` and `incidentDate` (the time of the main removal) come only from these files; nothing is written by hand.

## tools/drill-capture

- Code: `src/cli.ts` (arguments, exit codes), `api.ts` (a wrapper over the server's `CgClient`: no cache, a 300 ms pause between calls, a 20 s timeout), `find.ts`, `capture.ts`, `replay.ts`. The parsers, `loadPack`, `SignalEngine` and `loadDrillPacks` are imported from `apps/server/src`; there are no copies.
- Raw body: `CgGetOptions.raw` in `cg/client.ts` returns a `Buffer` from `arrayBuffer()`: bytes without decoding, so a BOM and invalid UTF-8 are preserved, and the sha256 is over these bytes. The call bypasses the cache, also the cache fallback when the credit governor refuses; retries, credit counting and the timeout are the same. The key is `COINGECKO_API_KEY`; without it `find` and `capture` exit with code 2. The base URL is a client constant.
- `capture`: the pool, then `ohlcv/second` (aggregate 1, limit 1000, `before_timestamp` going back to the start of the window, `token=<mint>`), `trades/range` (the cursor to the end of the window), `liquidity_events` (all kinds, 50 per page, going back to the start of the window), `info`, `top_holders` (20), `top_traders` (50). At most `--max-pages` (30) pages per endpoint. If the limit is reached and the window is not covered, `capture` fails with exit code 1, a message with the endpoint and the oldest time reached, and no pack folder. One file per page: `<endpoint>_<n>.json`; `loadPack` joins the pages. The mint is taken from the pool's `relationships` (not wSOL or USDC), otherwise from `--mint`.
- A 10-minute window takes at least 7 calls (pool, candles, trades, events, info, holders, traders), usually 8 to 12 (trade pages).
- Safeguards: `--pool` and `--mint` are checked as base58 addresses (32 to 44 characters), otherwise exit code 2; `--out` is required; inside a git repository `capture` refuses without `--allow-repo`; a non-empty `<out>/<slug>` is not overwritten.
- `find`: 2 megafilter lists sorted by `h1_trending` (all pools, and `pool_created_hour_max=24`) plus 2 calls per pool (`liquidity_events kind=remove`, `ohlcv/second` aggregate 30, limit 1000, about 8 hours). By default up to 30 pools: up to 62 calls. A series is removals at intervals of up to 5 minutes. Its share is the series removal divided by (the reserve now plus all removals since the start of the series); additions are not read. The price drop is taken from candle closes over 10 minutes. A candidate has a removal of at least 30% or a drop of at least 80%. A pool on which a call failed (400 for a DEX without events) is skipped and counted.
- `replay`: `loadPack` + `SignalEngine` + `replayPack`. An alarm is level 3, and the exit code is 0 only with it. The Rug Drill schedule comes from `readOne` in `packs.ts` for this folder (synthetic is allowed; neighbouring packs are not read): one step, a removal of `min(share, 80%)` at the 12th second. The pack's recorded removals are printed separately (the offset from the first and the share). The reason a pack is rejected is a warn line from `packs.ts`.
- Not verified on live responses: the order of `liquidity_events` (newest first holds for trades and candles, and is assumed for events), and the `holders`/`traders` wrappers of `top_holders`/`top_traders` (an assumption of `cgshapes.ts`). `meta.next_cursor` on `liquidity_events` and `trades/range` is present in the spike S4 samples.

## Packs in the repository

- `drill-packs/ice-20261205/`: ICE / SOL, PumpSwap, a removal of 99% of the liquidity on 2026-12-05 05:29:25Z. Window 05:09 to 05:40Z, 14 raw files and a manifest, 1709 events. It was captured with the `capture` command outside the repository and copied as a directory without edits. `packs.test.ts` loads all packs the same way as production.
- `replay`: S3 level 3 at 05:09:18Z, S1 level 3 at 05:29:25Z (the second of the removal). Rug Drill schedule: +12 s, pull 80%.
- Do not publish a "lead time" figure for this pack. In replay the insider set is built from `top_holders` and `top_traders` captured after the incident. The trades window (`trades/range` from 05:09:00Z) starts 5 s before S3 level 2 (05:09:05Z) and 18 s before level 3, so it truncates any earlier S3 trigger. The price minimum at 04:55:48Z lies before the trades window, so a lead of -810 s is meaningless. The honest signal of the pack is S1.
- The secret scanner skips `drill-packs/**/*.json` (public addresses in raw responses). The files hold no keys or headers.
