# server: alarm path

The alarm path turns market data into a Red Phone call and, for armed watches, an automatic exit. The worker runs all of it under the Redis leader lock; the api serves incidents and takes acks ([server.md](server.md)).

```mermaid
flowchart TD
  A["Pool feed: vault reserves"] --> E
  B["CoinGecko: price poll, trades on anomaly"] --> E
  E["SignalEngine: S1 to S8"] --> D["AlarmBook: dedupe per watch and signal"]
  D --> I["openOrJoinIncident: one open incident per watch"]
  I --> X{"decideAction: level, sensitivity, mode"}
  X -->|silent, headsup| N["raiseNotice: NoticePush"]
  X -->|call| R["AlarmPush: raiseAlarm, updateAlarm"]
  X -->|call_autoexit| K["keeper.autoExit, ring budget 4 s"]
  K -->|manual or late| R
  K --> G["guard execute: stage A, then B"]
  G --> S["finalize: EXECUTED, saved estimate"]
  S --> R
  W["sweepRepeats, sweepSent"] --> R
```

## Detector

`engine.ts` is pure: events in, signals out. Thresholds are constants in `detector.config.ts`; drops count from the window start, not the peak.

| Signal | Rule | Level |
| --- | --- | --- |
| S1 liquidity removal | both reserves fall `dropMin` 10% in 2 min | L2; L3 at `l3Drop` 30%, or `insiderL3Drop` 15% if the remover is an insider |
| S2 reserve anomaly | reserve falls beyond the price move, 5 min | L2 over `excessL2` 10 pp; L3 over `excessL3` 25 pp |
| S3 insider exit | insider sales in 5 min | L2: `quoteReserveShare` 10% of reserve or `supplyShare` 2% of supply. L3: `insidersL3` 3 insiders each over `minInsiderSaleShare` 0.5%, or creator sells `creatorSoldL3` 50% in 24 h |
| S4 seller pressure | 5 min, `minSellers` 3, sellers 3 x buyers, sell volume 2 x buy | L1; L2 with price down `priceDropL2` 15% |
| S5 crash | price down `drop` 30% in 60 s | L3 |
| S6 top holder | a top-10 holder sells `soldShare` 25% in 5 min | L1 |
| S7 depeg | off $1 by `devL2` 1% on every sample for 5 min; `devL3` 3% on 2 samples in a row | L2; L3 |
| S8 majors, SKR | fall in 60 min: `dropL1` 10%, `dropL2` 15%, `dropL3` 25% | L1 to L3 |

S7 covers USDC and USDT, S8 wSOL, SKR, wBTC, wETH; other tokens use S1 to S6. S2 needs a constant-product pool (PumpSwap). The insider set is the creator, the top 20 holders without pool or exchange labels, traders with PnL above $1,000 or 1% of supply, and the top 5 liquidity providers, refreshed every 60 min.

- **Action.** `decideAction`: L1 is `bubble` (quiet), `silent` (normal), `headsup` (combat); L2 is `silent`, `headsup`, `call`; L3 `call_autoexit`. Auto-exit needs mode `auto` and `ARMED`, else `call`. A `pin` watch gets at most `headsup`.
- **Incident.** Each signal that passes de-duplication opens or joins the watch's incident.
- **De-duplication.** `AlarmBook` allows one alarm per watch and signal per `DEDUPE_MS` (10 min, sliding); a higher level escalates. `claimRing` is one SQL statement: ring only if the incident is open and either never rang, or the action ranks higher, or the last ring is over 10 min old. Only the winner pushes.
- **Replay.** `replay.ts` feeds a pack (raw CoinGecko responses, sha256 checked) to the same engine and reports each signal's level, time and the lead time of the first L3 over the lowest price. `replay.test.ts` scales thresholds to show they matter. It proves the rules fire on a recorded event, not latency.

## Incidents and push

- **States.** Status: `manual_needed` (open), `auto_executed` (execution attached), `resolved` (closed without one). Call: `pending`, `answered`, `declined`, `missed`, `null` if it never rang. The first ack wins; a late ack stops repeats.
- **Closing.** An execution, cancelling the watch, a manual exit to a zero token balance, or a signal after 6 h of silence without an execution closes it.
- **Calls.** No ack in 45 s: `missed`. A missed L3 call of an open incident rings again after 2 min, at most twice. Sweeps run every 5 s.
- **Push.** Goes to the wallet's signed-in devices. `AlarmPush`: incident, level, mint, symbol, reason, status, status text, spoken text, signature, cluster, drill. `NoticePush`: level 1 or 2, style (`quiet`, `headsup`), detail, `exit` (1 only for heads-up on a non-`pin` watch). A notice goes out for the first signal, a higher level or a new reason at the same level, never after a ring, execution or resolve.
- **Text and FCM.** Alarm texts are English only. Without a usable `FCM_SERVICE_ACCOUNT` the worker logs the error name and sends no pushes; incidents still work. A failed send never stops a pass.

## Keeper

- **Caller.** Only the worker: the detector at `call_autoexit` (`withRetry` repeats every 500 ms on `execution_in_progress` or `execution_pending`, up to 25 s) and the sent sweep. No HTTP route calls it. The watch must be `auto` and `ARMED`, else `manual`.
- **Ring budget.** The detector waits 4 s (`AUTO_EXIT_RING_BUDGET_MS`). In time: `auto_executed`. Refused: `manual_needed`. Late: an "in progress" ring, then `auto_executed` if it lands.
- **Signs.** One v0 transaction (compute budget, guard `execute`), signed by the key file `KEEPER_KEYPAIR`, read once by the worker; without it calls answer `keeper_not_configured`. It pays fees and temp accounts and cannot redirect proceeds ([guard.md](guard.md) holds the on-chain guarantee).
- **Policy.** Simulate stage A, send if it passes. If refused and the guard enables stage B, send B with `min_out_b` at 85% of the estimate at current reserves (`no_estimate` if zero). A failed send re-runs once.
- **Limits.** 300,000 compute units at 100,000 micro-lamports; RPC call 1.5 s; rebroadcast every 400 ms up to 20 s; balance under 0.01 SOL answers `keeper_unfunded`.
- **DEX.** DAMM v2 only. A PumpSwap guard answers `unsupported_dex` and the user gets a manual call.
- **One send.** An `executions` row (`sent`) is written under a per-watch advisory lock before sending; a repeat resolves it by signature. `sweepSent` (15 s) settles rows still `sent` after about 60 s; if one failed, the keeper retries the exit while the watch is armed, except rows over 10 min old. "Did not run" goes out only if no newer send can land, or 120 s after the first.
- **Saved funds.** Proceeds in USD minus the same tokens at the current price (can be negative); at exit, 5 min, 1 h, 24 h.

## Guarantees

- The server signs no user transaction. The keeper key signs only guard `execute`; only the worker reads it. Logs hold error names, never key paths.
- At most one unresolved send per watch; after a crash or timeout it is settled by signature, not resent.
- One push per outcome. `updateAlarm` is one check-and-write statement: `auto_executed` is never replaced by `manual_needed`, "did not run" is replaced only by `auto_executed` and never raised for a resolved incident or finished watch. Two leaders overlapping is safe.
- A cancelled or executed watch gets no incident, call or notice. An ack works only for an incident addressed to that install's wallet.
- FCM or saved-estimate failures never change an exit.
- Wallet deletion locks rows in the keeper's order, so a racing alarm event cannot fail it (`auth/delete-me.race.test.ts`).
- Losing the leader lock stops all timers; a running keeper call finishes and updates its alarm.

## Known limitations

- Auto-exit runs on devnet and DAMM v2 only.
- CoinGecko trades without a hash are skipped. `liquidity_events` answers 400 for pump.fun, DLMM, DBC and LaunchLab pools.
- The call omits the user's loss: entry value is not stored.
- One worker: after a crash the leader key expires within 15 s.
- An alarm write after wallet deletion fails in the worker, is logged, not retried.
- Incident chart parameters are not confirmed live.

## Code and tests in `apps/server/src/`

- `detector/`: `engine.test.ts`, `detector.test.ts`, `notice.test.ts`, `replay.test.ts`.
- `incidents/` (`notifier.ts`: incidents and FCM): `incidents.test.ts`, `closing.test.ts`.
- `keeper/`: `keeper.test.ts`, `retry.test.ts`, `sweep.test.ts`.
- `worker/` (leader lock, feeds, jobs): `compose.test.ts`, `leader.test.ts`, `pool-feed.test.ts`.
