import { readFile } from 'node:fs/promises';
import { address, createKeyPairSignerFromBytes, isSolanaError, getBase64EncodedWireTransaction, getSignatureFromTransaction, type Address, type KeyPairSigner, type Signature } from '@solana/kit';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { Cluster } from '@scry/shared';
import { within } from '../api/errors.js';
import type { CgClient } from '../cg/client.js';
import { auditLog, executions, incidents, watches } from '../db/schema.js';
import { estimateOut, parsePool, PoolError, WSOL } from '../dex/damm-v2.js';
import { computeBudgetIxs, configPda, executeIx, guardProgramId, readConfig, readGuard, readGuardExecuted, DEX_DAMM_V2, type Idl, type OnChainGuard } from '../guard/ix.js';
import type { Rpc } from '../rpc/client.js';
import { bytesOf } from '../trade/market.js';
import { compileV0, TOKEN_PROGRAM } from '../trade/tx.js';
import { isLockTimeout, keeperTx } from './db.js';
import { computeSaved, recordSaved, SAVED_EXIT_PRIORITY } from './saved.js';

// SPEC 7.7: simulate + send <= 300 ms on a healthy RPC. These budgets only bound an unhealthy one; each call is raced separately.
export const KEEPER_RPC_BUDGET_MS = 1_500;
export const KEEPER_CONFIRM_WAIT_MS = 20_000; // SPEC 7.5: resend every 400 ms up to 20 s
export const KEEPER_POLL_MS = 400;
export const STAGE_B_MIN_OUT_PCT = 85n; // SPEC 6.4: expected output at current reserves x 0.85
/** Two temporary token accounts (Token-2022 ~2.2M lamports each, paid by the keeper and returned/closed) + fees + margin. */
export const KEEPER_MIN_LAMPORTS = 10_000_000n;
export { KEEPER_LOCK_TIMEOUT_MS, KEEPER_STATEMENT_TIMEOUT_MS } from './db.js';
export const MAX_SENDS_PER_CALL = 2; // SPEC 7.5 policy rounds in one autoExit: a failed send re-runs the policy once
export const KEEPER_SAVED_BUDGET_MS = 2_500; // the one attempt at the checkpoint-0 estimate after confirmation
/** Longest `finalize`: four event reads (one RPC budget and a 200 ms pause each), then the one checkpoint-0 attempt. The database writes are bounded by the keeper's own timeouts. */
export const KEEPER_FINALIZE_BOUND_MS = 4 * (KEEPER_RPC_BUDGET_MS + 200) + KEEPER_SAVED_BUDGET_MS;

export type AutoExitResult =
  | { status: 'executed'; stage: 'A' | 'B'; signature: string; executionId: string; amountOut: bigint | null; latencyMs: number; savedUsdEst: number | null;
      /** Alarm text only (scry-9t0.141), read from the transaction `finalize` already fetched; absent or null = unknown, the text stays plain. */
      amountIn?: bigint | null; tokenDecimals?: number | null; quoteIsWsol?: boolean }
  | { status: 'manual'; reason: string };

export type KeeperDeps = {
  db: PostgresJsDatabase;
  rpc: (cluster: Cluster) => Rpc;
  idl: Idl;
  /** SCRY_GUARD_PROGRAM_ID; default is the address in the IDL. */
  programId?: string;
  /** Null = no key configured: every call answers `manual` / `keeper_not_configured`. */
  signer: KeyPairSigner | null;
  clock?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onMetric?: (name: string, value: number) => void;
  cg?: CgClient; // for the checkpoint-0 saved estimate; absent = null
  log?: { warn: (o: object, msg: string) => void };
  rpcBudgetMs?: number;
  confirmWaitMs?: number;
  pollMs?: number;
};

/** Reads a Solana keypair JSON file (array of 64 bytes). Errors never carry the path or the content. */
export async function loadKeeperSigner(path: string | undefined): Promise<KeyPairSigner | null> {
  if (!path) return null;
  try {
    return await createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(await readFile(path, 'utf8')) as number[]));
  } catch {
    throw new Error('keeper key file unreadable');
  }
}

/**
 * Token decimals and "the quote is wSOL" from the token balances of the exit transaction (no extra request). A swap touches the base and the
 * quote mint only, so wSOL counts as the quote only when it is the sole other mint; anything else stays unknown and the alarm text stays plain.
 * Display only: a malformed response must never change the outcome of an exit, so any failure here is the unknown answer.
 */
function exitUnits(mint: string, meta: unknown): { tokenDecimals: number | null; quoteIsWsol: boolean } {
  try {
    const m = meta as { preTokenBalances?: unknown; postTokenBalances?: unknown } | null;
    const bal = [m?.preTokenBalances, m?.postTokenBalances].flatMap((x) => (Array.isArray(x) ? x : [])) as ({ mint?: string; uiTokenAmount?: { decimals?: unknown } } | null)[];
    const dec = bal.find((b) => b?.mint === mint)?.uiTokenAmount?.decimals;
    return { tokenDecimals: typeof dec === 'number' ? dec : null, quoteIsWsol: bal.some((b) => b?.mint === WSOL) && bal.every((b) => b?.mint === mint || b?.mint === WSOL) };
  } catch { return { tokenDecimals: null, quoteIsWsol: false }; }
}

const manual = (reason: string): AutoExitResult => ({ status: 'manual', reason });
const SENT = 'sent', CONFIRMED = 'confirmed', FAILED = 'failed';
type Exec = typeof executions.$inferSelect;
type Watch = typeof watches.$inferSelect;

/** Only a timeout or a transport/RPC failure is an RPC problem; anything else is a bug and surfaces as `internal_error`. */
const rpcFail = (e: unknown): AutoExitResult => {
  if (e instanceof Error && e.message === 'keeper rpc timeout') return manual('rpc_timeout');
  const n = (e as { name?: string } | null)?.name;
  if (isSolanaError(e) || (e instanceof TypeError && e.message === 'fetch failed') || n === 'AbortError' || n === 'TimeoutError') return manual('rpc_unavailable'); // a bare TypeError is a bug, not a transport error
  throw e;
};

/** Program error code of a failed simulation/transaction, e.g. `6012`; null when it is not a custom program error. */
const codeOf = (err: unknown): string | null => {
  const c = (err as { InstructionError?: [number, { Custom?: number }] } | null)?.InstructionError?.[1]?.Custom;
  return c === undefined ? null : String(c);
};
const errReason = (err: unknown) => { const c = codeOf(err); return c === null ? 'simulation_failed' : `program_error_${c}`; };

export function createKeeper(d: KeeperDeps) {
  const clock = d.clock ?? Date.now;
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const programId = guardProgramId(d.idl, d.programId);
  const budget = d.rpcBudgetMs ?? KEEPER_RPC_BUDGET_MS;
  const timed = <T,>(call: { send(): Promise<T> }): Promise<T> => within(call.send(), budget, () => new Error('keeper rpc timeout'));
  let warnedUnfunded = false;

  /** Marks the row confirmed and writes everything that belongs to the exit in one database transaction. */
  async function finalize(w: Watch, row: Exec, incidentId: string, latencyMs: number, rpc: Rpc, sentAtMs?: number): Promise<AutoExitResult> {
    const stage = row.stage as 'A' | 'B';
    let ev: ReturnType<typeof readGuardExecuted> = null, blockMs: number | undefined, meta: unknown = null;
    for (let i = 0; i < 4 && !ev; i++) {
      const t = await timed(rpc.getTransaction(row.signature as Signature, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 0 })).catch(() => null);
      ev = t?.meta?.logMessages ? readGuardExecuted(d.idl, t.meta.logMessages) : null;
      if (t?.blockTime != null) blockMs = Number(t.blockTime) * 1000;
      if (t?.meta) meta = t.meta;
      if (!ev) await sleep(200);
    }
    // a row settled later (resolvePrior): the time to the confirmation on chain, not to the moment this pass noticed it; no blockTime = as given
    if (sentAtMs !== undefined && blockMs !== undefined && blockMs > sentAtMs) latencyMs = blockMs - sentAtMs; // not later than the send (clock skew, 1 s resolution): the old value stays
    const home = row.incidentId ?? incidentId; // the incident this execution belongs to
    // watches before incidents: the order settleExit uses, so the two cannot deadlock
    // lock order of one keeper transaction: advisory lock (per watch), the executions row, watches, incidents, the event
    const outcome = await keeperTx(d.db, w.id, async (tx) => {
      const [cur] = await tx.select({ status: executions.status }).from(executions).where(eq(executions.id, row.id)).for('update');
      if (!cur) return 'gone' as const;
      if (cur.status === CONFIRMED) return 'done' as const; // another finalizer was first: no second event, the caller answers from the row
      const upd = await tx.update(executions).set({ status: CONFIRMED, amountIn: ev?.amountIn ?? null, amountOut: ev?.amountOut ?? null, latencyMs }).where(eq(executions.id, row.id)).returning({ id: executions.id });
      if (!upd.length) return 'gone' as const; // the row was deleted meanwhile (account deletion): nothing to finish
      await tx.update(watches).set({ status: 'EXECUTED' }).where(eq(watches.id, w.id)); // EXECUTED wins over CANCELLED
      await tx.update(incidents).set({ executionId: row.id, resolvedAt: sql`coalesce(${incidents.resolvedAt}, now())` }).where(inArray(incidents.id, [...new Set([home, incidentId])]));
      await tx.execute(sql`
        insert into incident_events (incident_id, kind, data)
        select ${home}::uuid, 'tx', ${JSON.stringify({ text: { key: 'event.auto_exit', params: { sec: Math.round(latencyMs / 100) / 10 } }, tx: row.signature })}::jsonb
        where not exists (select 1 from incident_events where incident_id = ${home}::uuid and kind = 'tx' and data->>'tx' = ${row.signature})`);
      return 'ok' as const;
    });
    if (outcome === 'gone') return manual('execution_removed');
    if (outcome === 'done') return answerConfirmed(row.id, incidentId) ;
    d.onMetric?.('keeper_decision_to_confirm_ms', latencyMs);
    let saved: number | null = null; // checkpoint 0, one bounded attempt
    if (ev && d.cg && w.pool) {
      try {
        saved = await within(computeSaved({ db: d.db, rpc: d.rpc, cg: d.cg }, { incident_id: home, amount_in: ev.amountIn.toString(), amount_out: ev.amountOut.toString(), mint: w.mint, cluster: w.cluster as Cluster, pool: w.pool }, SAVED_EXIT_PRIORITY), KEEPER_SAVED_BUDGET_MS);
        if (saved !== null) await recordSaved(d.db, home, 0, saved);
      } catch { saved = null; }
    }
    return { status: 'executed', stage, signature: row.signature, executionId: row.id, amountOut: ev?.amountOut ?? null, latencyMs, savedUsdEst: saved, amountIn: ev?.amountIn ?? null, ...exitUnits(w.mint, meta) };
  }

  /** One transaction per watch: the row is written before the send, so a crash after the send cannot lead to a second one. */
  async function claim(w: Watch, incidentId: string, stage: 'A' | 'B', signature: string, lastValid: bigint): Promise<boolean> {
    return keeperTx(d.db, w.id, async (tx) => {
      const live = await tx.select({ id: executions.id }).from(executions).where(and(eq(executions.watchId, w.id), inArray(executions.status, [SENT, CONFIRMED]))).limit(1);
      if (live.length) return false;
      await tx.insert(executions).values({ watchId: w.id, incidentId, stage, signature, status: SENT });
      await tx.insert(auditLog).values({ wallet: w.wallet, action: 'keeper.send', data: { signature, incidentId, lastValidBlockHeight: lastValid.toString() } });
      return true;
    });
  }

  /** Waits for `confirmed`, rebroadcasting the same signed transaction (same signature, so never a second execution). */
  async function awaitConfirm(rpc: Rpc, signature: string, wire: string): Promise<{ outcome: 'confirmed' | 'timeout' } | { outcome: 'failed'; err: unknown }> {
    const deadline = clock() + (d.confirmWaitMs ?? KEEPER_CONFIRM_WAIT_MS);
    for (;;) {
      try {
        const v = (await timed(rpc.getSignatureStatuses([signature as Signature]))).value[0];
        if (v && (v.confirmationStatus === 'confirmed' || v.confirmationStatus === 'finalized')) return v.err ? { outcome: 'failed', err: v.err } : { outcome: 'confirmed' }; // a failure counts only once confirmed
      } catch { /* keep polling until the deadline */ }
      if (clock() >= deadline) return { outcome: 'timeout' };
      await sleep(d.pollMs ?? KEEPER_POLL_MS);
      await timed(rpc.sendTransaction(wire as never, { encoding: 'base64', skipPreflight: true })).catch(() => {});
    }
  }

  /** The answer of an execution that is already confirmed (also links the current incident to it). */
  async function answerConfirmed(rowId: string, incidentId: string): Promise<AutoExitResult> {
    const [row] = await d.db.select().from(executions).where(eq(executions.id, rowId));
    if (!row) return manual('execution_removed');
    await keeperTx(d.db, row.watchId, (tx) => tx.update(incidents).set({ executionId: row.id, resolvedAt: sql`coalesce(${incidents.resolvedAt}, now())` }).where(eq(incidents.id, incidentId))); // same timeouts and lock order as finalize
    const [i] = await d.db.select({ s: incidents.savedUsdEst }).from(incidents).where(eq(incidents.id, row.incidentId ?? incidentId));
    return { status: 'executed', stage: row.stage as 'A' | 'B', signature: row.signature, executionId: row.id, amountOut: row.amountOut, latencyMs: row.latencyMs ?? 0, savedUsdEst: i?.s == null ? null : Number(i.s) };
  }

  /** A row from an earlier call: confirmed = answer from it; sent = resolve by signature, never re-send. */
  async function resolvePrior(w: Watch, rpc: Rpc, incidentId: string, start: number): Promise<AutoExitResult | null> {
    const [row] = await d.db.select().from(executions).where(and(eq(executions.watchId, w.id), inArray(executions.status, [SENT, CONFIRMED]))).limit(1);
    if (!row) return null;
    if (row.status === CONFIRMED) return answerConfirmed(row.id, incidentId);
    try {
      const [a] = await d.db.select({ data: auditLog.data, ts: auditLog.ts }).from(auditLog).where(and(eq(auditLog.action, 'keeper.send'), sql`${auditLog.data}->>'signature' = ${row.signature}`)).limit(1);
      const v = (await timed(rpc.getSignatureStatuses([row.signature as Signature], { searchTransactionHistory: true }))).value[0];
      if (v && (v.confirmationStatus === 'confirmed' || v.confirmationStatus === 'finalized')) {
        if (v.err) { await d.db.update(executions).set({ status: FAILED }).where(eq(executions.id, row.id)); return null; }
        return await finalize(w, row, incidentId, a ? clock() - a.ts.getTime() : clock() - start, rpc, a?.ts.getTime()); // from that send, not from this call
      }
      const lv = (a?.data as { lastValidBlockHeight?: string } | undefined)?.lastValidBlockHeight;
      if (lv === undefined) return manual('execution_pending'); // no record of the blockhash: it may still land, never call it expired
      if ((await timed(rpc.getBlockHeight({ commitment: 'confirmed' }))) <= BigInt(lv)) return manual('execution_pending');
      await d.db.update(executions).set({ status: FAILED }).where(eq(executions.id, row.id)); // blockhash expired: it can never land
      return null;
    } catch (e) {
      return rpcFail(e); // unknown state: do not send anything
    }
  }

  async function run({ incidentId, watchId }: { incidentId: string; watchId: string }, reconcileOnly = false): Promise<AutoExitResult> {
    const start = clock();
    const signer = d.signer;
    if (!signer) return manual('keeper_not_configured');
    const [w] = await d.db.select().from(watches).where(eq(watches.id, watchId));
    if (!w) return manual('watch_not_found');
    const rpc = d.rpc(w.cluster as Cluster);
    const prior = await resolvePrior(w, rpc, incidentId, start);
    if (prior) return prior;
    if (reconcileOnly) return manual('execution_not_landed'); // the old row is now `failed`; the exit policy is not run again
    if (w.mode !== 'auto') return manual('watch_not_auto');
    if (w.status !== 'ARMED') return manual('watch_not_armed');
    if (!w.guardPda || !w.pool) return manual('watch_has_no_guard');
    const keeper = signer.address, wGuard = w.guardPda, wPool = w.pool;

    /** One pass of the SPEC 7.5 policy on fresh chain state: at most one send. A transaction that failed on chain comes back as `{ err }`. */
    const round = async (): Promise<AutoExitResult | { err: unknown }> => {
    let g: OnChainGuard | null, cfg: ReturnType<typeof readConfig>, poolBytes: Uint8Array | null, mintOwner: Address | null, blockhash, keeperLamports: bigint;
    try {
      const [accs, bh] = await Promise.all([
        timed(rpc.getMultipleAccounts([address(wGuard), await configPda(programId), address(wPool), address(w.mint), keeper], { encoding: 'base64' })),
        timed(rpc.getLatestBlockhash({ commitment: 'confirmed' })),
      ]);
      const [ga, ca, pa, ma, ka] = accs.value;
      g = ga && ga.owner === programId ? readGuard(d.idl, bytesOf(ga.data as unknown as [string, string])) : null;
      cfg = ca ? readConfig(d.idl, bytesOf(ca.data as unknown as [string, string])) : null;
      poolBytes = pa ? bytesOf(pa.data as unknown as [string, string]) : null;
      mintOwner = ma ? (ma.owner as Address) : null;
      keeperLamports = BigInt(ka?.lamports ?? 0);
      blockhash = bh.value;
    } catch (e) { return rpcFail(e); }
    if (!g) return manual('guard_not_on_chain');
    if (!cfg) return manual('config_unreadable');
    if (cfg.paused) return manual('program_paused');
    if (g.dex !== DEX_DAMM_V2) return manual('unsupported_dex');
    if (g.pool !== wPool || !poolBytes || !mintOwner) return manual('pool_mismatch');
    let pool;
    try { pool = parsePool(poolBytes); } catch (e) { if (e instanceof PoolError) return manual('pool_unsupported'); throw e; }
    let quoteProgram: Address = TOKEN_PROGRAM; // wSOL is always the classic token program
    if (g.quoteMint !== WSOL) {
      try { quoteProgram = ((await timed(rpc.getAccountInfo(address(g.quoteMint), { encoding: 'base64' }))).value?.owner ?? TOKEN_PROGRAM) as Address; } catch (e) { return rpcFail(e); }
    }
    const guard = g, guardAddr = address(wGuard);

    // returns the signed wire transaction when the simulation passes, else the failure reason
    const prepare = async (stage: 'A' | 'B', minOutB: bigint): Promise<{ wire: string; signature: string } | { reason: string }> => {
      const built = await executeIx(d.idl, programId, { keeper, guard: guardAddr, g: guard, pool, stage, minOutB, baseProgram: mintOwner!, quoteProgram, execFeeBps: cfg!.execFeeBps, treasury: address(cfg!.treasury) });
      if (!built.ok) return { reason: built.reason };
      const tx = compileV0(keeper, blockhash, [...computeBudgetIxs(), built.ix]);
      const sim = (await timed(rpc.simulateTransaction(getBase64EncodedWireTransaction(tx as never) as never, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }))).value;
      if (sim.err) return { reason: errReason(sim.err) };
      const [sig] = await signer.signTransactions([tx as never]);
      const signed = { ...tx, signatures: { ...tx.signatures, ...sig } };
      return { wire: getBase64EncodedWireTransaction(signed as never), signature: getSignatureFromTransaction(signed as never) };
    };

    /** Claim, send, confirm. A transaction that failed on chain comes back as its error (the row is marked failed). */
    const go = async (stage: 'A' | 'B', ready: { wire: string; signature: string }): Promise<AutoExitResult | { err: unknown }> => {
      if (keeperLamports < KEEPER_MIN_LAMPORTS) {
        if (!warnedUnfunded) { warnedUnfunded = true; d.log?.warn({ keeper }, 'keeper balance below the minimum for execute'); }
        return manual('keeper_unfunded');
      }
      if (!(await claim(w, incidentId, stage, ready.signature, blockhash.lastValidBlockHeight))) return (await resolvePrior(w, rpc, incidentId, start)) ?? manual('execution_in_progress');
      try {
        await timed(rpc.sendTransaction(ready.wire as never, { encoding: 'base64', skipPreflight: true }));
      } catch (e) { return rpcFail(e); } // row stays `sent`: the next call resolves it by signature
      const r = await awaitConfirm(rpc, ready.signature, ready.wire);
      const [row] = await d.db.select().from(executions).where(eq(executions.signature, ready.signature));
      if (!row) return manual('execution_removed'); // deleted during the execution (account deletion)
      if (r.outcome === 'confirmed') return finalize(w, row, incidentId, clock() - start, rpc);
      if (r.outcome === 'failed') { await d.db.update(executions).set({ status: FAILED }).where(eq(executions.id, row.id)); return { err: r.err }; }
      return manual('confirmation_timeout');
    };

    /** SPEC 7.5 step 3: min_out_b = expected output at the current reserves x 0.85; never sent with a zero or unknown estimate. */
    const stageB = async (aReason: string): Promise<AutoExitResult | { err: unknown }> => {
      const ta = (await timed(rpc.getAccountInfo(address(guard.tokenAccount), { encoding: 'base64' }))).value;
      const bytes = ta ? bytesOf(ta.data as unknown as [string, string]) : new Uint8Array(0);
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const amount = bytes.length >= 129 ? [v.getBigUint64(64, true), v.getBigUint64(121, true)].reduce((a, b) => (b < a ? b : a)) : 0n; // min(amount, delegated_amount)
      if (amount === 0n) return manual(aReason);
      const minOutB = (estimateOut(pool, amount, guard.baseIsA) * STAGE_B_MIN_OUT_PCT) / 100n; // 0 for a drained pool: estimateOut does not throw
      if (minOutB <= 0n) return manual('no_estimate');
      const ready = await prepare('B', minOutB);
      if ('reason' in ready) return manual(`${aReason};${ready.reason}`);
      return go('B', ready);
    };

    try {
      const a = await prepare('A', 0n);
      if ('reason' in a) return guard.stageB ? await stageB(a.reason) : manual(a.reason);
      return await go('A', a);
    } catch (e) { return rpcFail(e); }
    };

    // The DEX decides what an on-chain failure looks like (DAMM v2 reports a floor miss as its own error, not the Guard's),
    // so no single code is matched: after any on-chain failure the policy runs again on fresh state, up to MAX_SENDS_PER_CALL sends.
    let last: unknown = null;
    for (let sends = 0; sends < MAX_SENDS_PER_CALL; sends++) {
      const r = await round();
      if ('status' in r) return r;
      last = r.err;
    }
    return manual(errReason(last));
  }

  /** Never rejects: an unexpected error is `manual` / `internal_error`; the log carries only the error name. */
  async function autoExit(a: { incidentId: string; watchId: string }, reconcileOnly = false): Promise<AutoExitResult> {
    try {
      return await run(a, reconcileOnly);
    } catch (e) {
      if (isLockTimeout(e)) return manual('execution_in_progress'); // another keeper holds the per-watch lock
      d.log?.warn({ errName: (e as { name?: string } | null)?.name }, 'keeper internal error');
      return manual('internal_error');
    }
  }

  /** Only settles a `sent` row (landed: finalize; blockhash expired: `failed`); never sends. For rows too old to be worth a new exit. */
  const reconcile = (a: { incidentId: string; watchId: string }) => autoExit(a, true);
  return { autoExit: (a: { incidentId: string; watchId: string }) => autoExit(a), reconcile };
}
