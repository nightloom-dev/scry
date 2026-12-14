# drill-capture

Records real past rug-pull incidents from CoinGecko into drill packs (SPEC 8.3) and replays them through the server's detector.
The CoinGecko key is read from `COINGECKO_API_KEY`; it is never printed or written. `replay` needs no key.

```
pnpm --filter @scry/drill-capture exec tsx src/cli.ts <command> ...
```

## find

Candidates among trending and recent PumpSwap and DAMM v2 pools: a removal (or a short series of removals) of at least 30% of the
reserve, or a price fall of at least 80% within 10 minutes. One line per candidate: pool, mint, symbol, time, share removed, number
of separate removals and their span, price drop, and a ready `capture` command. The run prints how many CoinGecko calls it made
(2 megafilter lists + 2 calls per examined pool).

```
find --max-pools 30 --since 2026-12-12T00:00:00Z --dex pumpswap,damm-v2 --json
```

## capture

Saves the raw response bodies of `ohlcv/second` (aggregate 1), `trades/range`, `liquidity_events`, `tokens/{mint}/info`,
`top_holders`, `top_traders` and `pools/{pool}` for a window, and writes `<out>/<slug>/manifest.json` (the format `replay.ts` reads).

```
capture --pool <address> --from 2026-12-05T05:09:00Z --to 2026-12-05T05:40:00Z --slug ice-20261205 --out /path/outside/the/repo [--max-pages 30]
```

**A cut window fails, it is never saved short:** each paged endpoint (`ohlcv/second`, `trades/range`, `liquidity_events`) is read newest first up to `--max-pages` pages (default 30). If the cap is reached while data is left in the window, `capture` exits 1, names the endpoint and the oldest time reached, and leaves no pack directory. Raise `--max-pages` or narrow the window.

**Honesty rule:** every body is stored byte for byte as received (no parsing, re-serialising or editing); the manifest records the
request parameters and a sha256 per file, never the key or a header. A pack with edited data is not a pack.

**Capture outside the repository, then copy:** `--out` is required and the command refuses a directory inside a git work tree
(`--allow-repo` overrides it). A pack that replays to a level-3 alarm is copied as a whole directory into `drill-packs/<slug>/` and
committed; the secret scanner allows `drill-packs/**/*.json` (public token and wallet addresses in raw CoinGecko bodies). The server
test `packs.test.ts` loads every committed pack the way production does (sha256 of every file, no synthetic packs).

## replay

```
replay <pack dir> [--json]
```

Loads the pack with the server's `loadPack`, runs the detector engine over it and prints when each signal fired, the alarm level
reached, the price minimum and the lead of the first level-3 alarm before it, and the Rug Drill schedule the pack gives (or why it
is not usable). Exit code 0 if the pack loads and a level-3 alarm fires, 1 otherwise.
