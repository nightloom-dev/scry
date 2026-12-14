# server: Rug Drill

Supplements [server.md](server.md). SPEC 8.2-8.4.

Rug Drill is a rehearsal of a rug pull. The server creates a real pool on devnet with a training token, the user arms a guard on it, and the server pulls the liquidity on a schedule. The alarm path and the keeper react as in a real rug. It runs on devnet only, with the server's own drill authority key. The API holds no key.

## Flow

```mermaid
flowchart TD
  A["POST /v1/drill/setup"] --> B["row requested"]
  B --> C["drillJob: setting_up, chain.setup: pool and drip"]
  C --> D["row ready"]
  D --> E["app arms an auto watch, POST start"]
  E --> F["row running"]
  F --> G["drillJob: pullLiquidity at start + 12 s"]
  G --> H["detector: S1 level 3, incident"]
  H --> I["keeper: exit"]
  I --> J["GET /v1/drill/:id: executed"]
  J --> K["drillJob: chain.cleanup after 24 h"]
```

Code: `apps/server/src/drill/` (`job.ts` is a leader task run once a second). Setup, pull and cleanup never wait for each other; each step is claimed with one conditional `UPDATE`.

## Statuses

| Row status | Meaning | Moved on by |
| --- | --- | --- |
| `requested` | inserted by the API, hidden (404) | the job claims it, or it fails after 45 s |
| `setting_up` | claimed by the job, hidden | `chain.setup` returns (`ready`) or fails (`failed`) |
| `ready` | pool exists | `POST /v1/drill/:id/start` |
| `running` | pull due at start + 12 s | `failed` after a definite pull failure and its retry; else the app status is computed |
| `failed` | setup or pull failed, or the API gave up | final |

The app sees a status computed on read: `ready`, `running`, `triggered` (an incident of the wallet's watch on the drill mint started after the start), `executed` (that incident has a confirmed execution; wins over a stored `failed`), `failed` (row failed, or 3 minutes after the start without a confirmed execution). Start needs an armed `auto` devnet watch on the drill mint, else 409 `drill_not_armed`. A repeated start returns the current state.

## Limits

Limits are per wallet. There is no global cap; the bound is the authority balance.

| Constant | Value | Effect |
| --- | --- | --- |
| `DRILL_LIMITS` | gap 10 min, 5 per 24 h | else 429 with `Retry-After` |
| `DRILL_FAILED_GAP_MS` | 60 s | gap after a failed row that reached the chain (it still counts toward the cap) |
| `DRILL_SETUP_WAIT_MS` | 45 s | API wait for `ready`, then 503 and the row fails |
| `DRILL_PULL_AT_MS`, `DRILL_MAX_PULL_PCT` | 12 s, 80 | pull time and largest share pulled (the app is told the pack's real share) |
| `DRILL_FAIL_AFTER_MS` | 3 min | no execution: `failed` |
| `DRILL_CHAIN_LIMIT_MS` | reserve 5 s, setup 40 s, pull 15 s, cleanup 60 s | job cuts a call; a cut is a failure |
| `DRILL_CLEANUP_AFTER_MS`, `DRILL_CLEANUP_ATTEMPTS` | 24 h, 3 | pool cleanup age and tries |
| `DRILL_PULL_RETRIES` | 2 | pull tries, only after a definite failure |
| `DRILL_SETUP_NEED_LAMPORTS` | 5.3 SOL | a setup needs at least this authority balance |

Limits and drip also count a deleted account's rows, so a re-created account inherits them ([privacy](server-privacy.md)). Check and insert run under one per-wallet advisory lock. No usable pack or no worker marker (15 s TTL): 503 `drill_unavailable`.

## Chain operations and cost

| Operation | On chain |
| --- | --- |
| `setup` | tx 1: mint `DRILL` (6 decimals, no freeze), whole 1e9 supply to the authority. tx 2: wrap 5 SOL, create a DAMM v2 pool (wSOL is token A, 1% fee, full range, position not locked), and in the same tx the 0.05 SOL drip to the user |
| `pullLiquidity` | removes `liquidity * pct / 100` (whole percent) and closes the wSOL account |
| `cleanup` | removes the rest, claims fees, closes the position, burns the remaining `DRILL`, closes temporary accounts; each step checks what still exists, so a repeat sends nothing |

- The position NFT key derives from the authority's signature over `scry-drill-position-nft-v1:<mint>`: the position is found from the pool alone, and nobody else can compute the key.
- Pull and cleanup refuse (nothing sent) unless the pool is the DAMM v2 pool of (wSOL, mint) and the mint's authority is the drill authority. A position not the authority's is never touched: pull refuses, cleanup skips it.
- `setup` errors carry `stage`: `balance` (nothing sent), `token` (tx 2 never sent), `pool` (tx 2 sent). The job stores mint and pool of a `pool` failure on the failed row for cleanup.

Cost: a setup takes about 5.1 SOL from the authority (5 SOL of liquidity, the drip, rent, fees). The pull returns its share of the pool's SOL; cleanup returns the rest and the position rent. The rent of pool, two vaults and mint stays, and so does the drip; the chain test asserts the rent loss is below 0.03 SOL. The job warns below 50 SOL.

### The pull is never sent twice

1. The job sets `pullState = 'claimed'` with a conditional `UPDATE` (only from `''` or `retry`) before the chain call. Concurrent passes get no row.
2. If the pull was sent but not confirmed in time, `pullLiquidity` throws `DrillChainTimeout`. The job's 15 s limit throws the same name.
3. That error stores `pullState = 'timeout'`, which is never claimed again. The row stays `running`, so a late execution still shows as `executed`; the 3-minute rule fails it otherwise.
4. Only a definite failure (rejected on send, failed on chain, error before sending) allows one retry.

## What the user sees

- Timeline: `start` at 0, `lp_removed` at the real pull moment, then `detected` and `executed`.
- Detection latency (`drill.detected`): incident start minus `pulledAt`, set when the job claims the pull just before sending it, in real seconds, one decimal. `drill.executed` shows the execution's `latency_ms`, the number in the push "executed in N s".
- A drill replays a recorded pack ([drill.md](drill.md)): before its main removal the price history runs 20 times faster (`DRILL_SPEED`), so second 12 is the removal.
- `savedPer100Usd` exists only with `executed`: 100 x (1 - price 5 min after the trigger / price at the trigger), clamped 0..100. A moment past the last candle gives `null`.
- The pull waits until the detector tracks `devnet:<mint>` and the pool feed has read the pool. The job registers the authority as creator and insider, so S1 reaches level 3 at `insiderL3Drop` (15%).

## Guarantees

- The key is the file `DRILL_AUTHORITY_KEYPAIR` names, read by the worker only. An unreadable file is a startup error that never prints the path or content.
- Devnet only: genesis check, and the chain refuses pools and mints the authority did not make.
- A pull is never sent twice. Every chain call has a time limit, so a hung call never holds a phase while the marker says the drill is up.
- At most one drip per wallet per 24 h, also across account deletion, and never without its pool.
- A wallet sets up, starts and reads only its own drills: a foreign `body.wallet` is 403 `wallet_mismatch`, a foreign id 404.
- A row that failed before the chain was called costs the wallet nothing.
- A pool from a setup that outlived its limit is stored on the failed row for cleanup, and no second drip follows.

## Known limitations

- Devnet only; the token has no value.
- What the pull leaves in a pool (all 5 SOL if there was no pull) waits for cleanup, 24 h after creation. Without SOL for a setup, setup answers 503; without SOL for fees, a pull or cleanup fails.
- After three failed cleanups the pool and its liquidity stay on chain. Pool, vaults and mint are never closed (the program has no pool close).
- A `token`-stage failure may leave a mint and token account no cleanup finds (about 0.0035 SOL). A process stop before a late setup result loses that pool.
- A mint the detector never tracks is not pulled; the drill fails after 3 minutes.
- One pack serves all drills: `DRILL_PACK`, else the first by slug.

## Tests

`apps/server/src/drill/drill.test.ts`, `chain-devnet.test.ts` (LiteSVM, real `damm_v2.so`), `packs.test.ts`; `apps/server/src/worker/drill-wiring.test.ts`.
