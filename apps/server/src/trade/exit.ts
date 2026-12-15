import { routes, type Cluster, type UnsignedTx } from '@scry/shared';
import { address, type Address } from '@solana/kit';
import { and, asc, eq, notInArray, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { Uuid } from '../api/ids.js';
import { fail, within } from '../api/errors.js';
import { cannotTake, estimateOut, WSOL } from '../dex/damm-v2.js';
import { incidentEvents, incidents, tokenIndex, watches } from '../db/schema.js';
import { cancelIx, guardProgramId } from '../guard/ix.js';
import { amountAt64, bytesOf, loadMarket, sellInstructions } from './market.js';
import { RPC_BUDGET_MS, timedRpc } from '../rpc/client.js';
import type { TradeDeps } from './routes.js';
import { ata, unsignedV0 } from './tx.js';
import { cancelIfClosed, FINISHED, rowOf, type Watch } from './watches.js';

export const EXIT_DEADLINE_MS = 20_000; // whole `exit/prepare` request: positions not reached by then are skipped (target all)
export const EXIT_MAX_TXS = 10; // transactions in one bundle (one signing round); positions beyond are skipped (target all)
const PCT_UNITS = 1_000_000n; // 100% in integer units; pct has at most four decimals here
type Failure = { status: number; code: string; message: string };
type Sell = { mint: string; tx: UnsignedTx; out: bigint; wsol: boolean };

/** What exit needs from `tradeRoutes`; passed in because those closures own the RPC budget and error mapping. */
export type ExitHelpers = {
  upstreamFail: (e: unknown) => Failure | null;
  upstreamError: (req: FastifyRequest, reply: FastifyReply, e: unknown, what: string) => unknown;
  common: (reply: FastifyReply, wallet: string | undefined, bodyWallet: string, cluster: Cluster) => unknown;
  solPriceUsd: (mint: string) => Promise<number | null>;
  slippageBps: number;
};
const clock = (d: TradeDeps) => (d.now ?? (() => new Date()))();
const short = (m: string) => `${m.slice(0, 4)}…${m.slice(-4)}`;

export async function exitRoutes(app: FastifyInstance, d: TradeDeps & { auth: preHandlerAsyncHookHandler }, h: ExitHelpers) {
  const programId = guardProgramId(d.idl, d.programId);
  const now = () => clock(d).getTime();
  const r = routes.exitPrepare;
  /** The wallet's live Guard row of a position (only an `auto` watch has an armed Guard account). */
  const liveWatches = (wallet: string, cluster: Cluster, mint?: string) =>
    d.db.select().from(watches).where(and(eq(watches.wallet, wallet), eq(watches.cluster, cluster), eq(watches.mode, 'auto'),
      notInArray(watches.status, [...FINISHED]), mint ? eq(watches.mint, mint) : undefined)).orderBy(asc(watches.armedAt), asc(watches.mint));

  app.post(r.path, { preHandler: d.auth }, async (req, reply) => {
    const body = r.body.safeParse(req.body);
    if (!body.success) return fail(reply, 400, 'bad_request', 'invalid body');
    const { target, pct, cluster, wallet } = body.data;
    const bad = h.common(reply, req.wallet, wallet, cluster);
    if (bad) return bad;

    // positions to sell: mint, pool known from the watch, live Guard row
    let positions: { mint: string; pool: string | null; guard?: Watch }[];
    let refOverride: string | undefined;
    if (target.kind === 'all') {
      positions = (await liveWatches(wallet, cluster)).map((w) => ({ mint: w.mint, pool: w.pool, guard: w }));
      if (!positions.length) return fail(reply, 404, 'no_protected_positions', 'no protected positions to exit');
    } else if (target.kind === 'incident') {
      // the incident must be the wallet's own and on this cluster: anything else is a 404, never a hint that it exists
      const [hit] = Uuid.safeParse(target.incidentId).success
        ? await d.db.select({ w: watches }).from(incidents).innerJoin(watches, eq(watches.id, incidents.watchId))
          .where(and(eq(incidents.id, target.incidentId), eq(watches.wallet, wallet), eq(watches.cluster, cluster))).limit(1)
        : [];
      if (!hit) return fail(reply, 404, 'not_found', 'incident not found');
      const live = hit.w.mode === 'auto' && !FINISHED.includes(hit.w.status as never) ? hit.w : undefined;
      positions = [{ mint: hit.w.mint, pool: hit.w.pool, guard: live }];
      refOverride = target.incidentId;
    } else {
      const guard = (await liveWatches(wallet, cluster, target.mint))[0];
      positions = [{ mint: target.mint, pool: guard?.pool ?? null, guard }];
    }

    const rpc = d.rpc(cluster);
    const owner = address(wallet);
    const units = BigInt(Math.round(pct * 10_000));
    const deadlineAt = now() + (d.exitDeadlineMs ?? EXIT_DEADLINE_MS);
    /** Every RPC call is capped by the per-call budget and by what is left of the whole request. */
    const t = <T,>(call: { send(): Promise<T> }) => timedRpc(call, d.rpcBudgetMs ?? RPC_BUDGET_MS, deadlineAt - now());
    const maxTxs = d.exitMaxTxs ?? EXIT_MAX_TXS;

    /** One sale, or the reason it cannot be made. Only RPC and pool failures are reasons; anything else is a bug and throws. */
    const sellOne = async (p: (typeof positions)[number], blockhash: Parameters<typeof unsignedV0>[1]): Promise<Sell | Failure> => {
      try {
        const poolAddr = p.pool ?? (await d.findPool(cluster, p.mint));
        if (!poolAddr) return { status: 404, code: 'pool_not_found', message: 'no pool for this token' };
        const m = await loadMarket(rpc, poolAddr, p.mint, wallet, { anyQuote: true, timed: t });
        if (m.userBalance <= 0n) return { status: 400, code: 'nothing_to_sell', message: 'no balance to sell' };
        const amount = (m.userBalance * units) / PCT_UNITS;
        if (amount <= 0n) return { status: 400, code: 'amount_too_small', message: 'the amount is too small to sell' };
        const out = estimateOut(m.state, amount, !m.quoteIsA);
        // the pool cannot take this amount (drained, or past its price range): no_liquidity. Otherwise it is dust that floors to 0.
        if (out <= 0n) return cannotTake(m.state, amount, !m.quoteIsA)
          ? { status: 409, code: 'no_liquidity', message: 'the pool cannot pay out for this amount' }
          : { status: 400, code: 'amount_too_small', message: 'the amount is too small to sell' };
        const minOut = (out * BigInt(10_000 - h.slippageBps)) / 10_000n || 1n;
        // Guard rule (docs/modules/guard.md): `cancel` closes the Guard and revokes the delegate; `execute` only sells what is
        // delegated, so a Guard left armed on an emptied account could never fire. Selling the whole balance therefore cancels in
        // the same transaction, before the swap, but only if the Guard account is really on chain (a cancel that never reached us,
        // `close_stale` or an execute that left a remainder close it, and `cancel` on a missing account would fail the whole sale).
        // A partial sale leaves the Guard armed: its delegation still covers the remaining balance (the owner may `update` it).
        let cancel = false;
        if (p.guard?.guardPda && amount === m.userBalance) {
          const g = (await t(rpc.getAccountInfo(address(p.guard.guardPda), { encoding: 'base64' }))).value;
          cancel = !!g && g.owner === programId;
        }
        const ixs = [
          ...(cancel ? [await cancelIx(d.idl, programId, { owner, mint: m.mint, tokenProgram: m.tokenProgram, tokenAccount: await ata(owner, m.mint, m.tokenProgram) })] : []),
          ...(await sellInstructions(m, wallet, amount, minOut)),
        ];
        const symbol = (await d.db.select({ s: tokenIndex.symbol }).from(tokenIndex).where(eq(tokenIndex.mint, p.mint)).limit(1))[0]?.s ?? short(p.mint);
        const refId = refOverride ?? p.guard?.guardPda ?? undefined;
        return {
          mint: p.mint, out, wsol: m.quoteMint === WSOL,
          tx: { purpose: 'exit', tx: unsignedV0(owner, blockhash, ixs), description: { key: 'tx.exit', params: { symbol } }, ...(refId ? { refId } : {}) },
        };
      } catch (e) {
        const f = h.upstreamFail(e);
        if (!f) throw e;
        return f;
      }
    };

    try {
      const { value: blockhash } = await t(rpc.getLatestBlockhash({ commitment: 'confirmed' }));
      const sells: Sell[] = [];
      let firstSkip: Failure | undefined;
      for (const p of positions) {
        // skipped positions are visible only in this log line: the contract has no field for them
        const skip = (f: Failure) => {
          if (target.kind !== 'all') return;
          firstSkip ??= f;
          req.log.warn({ mint: p.mint, reason: f.code }, 'exit: position skipped');
        };
        if (sells.length >= maxTxs) { skip({ status: 400, code: 'too_many_positions', message: 'too many positions for one bundle' }); continue; }
        if (now() >= deadlineAt) { skip({ status: 502, code: 'rpc_unavailable', message: 'exit preparation ran out of time' }); continue; }
        const s = await sellOne(p, blockhash);
        if ('tx' in s) sells.push(s);
        else if (target.kind === 'all') skip(s);
        else return fail(reply, s.status, s.code, s.message);
      }
      if (!sells.length) {
        const f = firstSkip ?? { status: 400, code: 'nothing_to_sell', message: 'no balance to sell' };
        return fail(reply, f.status, f.code, f.message);
      }
      // the price call is bounded by what is left too; no time or no price is a null, not an error
      const solUsd = sells.some((s) => s.wsol) && deadlineAt > now() ? await within(h.solPriceUsd(sells[0]!.mint), deadlineAt - now()).catch(() => null) : null;
      // USD only when every sale pays wSOL and a SOL price exists
      const usd = solUsd !== null && sells.every((s) => s.wsol) ? sells.reduce((a, s) => a + (Number(s.out) / 1e9) * solUsd, 0) : null;
      return reply.send(r.response.parse({ bundle: { cluster, transactions: sells.map((s) => s.tx) }, expectedOutUsd: usd }));
    } catch (e) {
      return h.upstreamError(req, reply, e, 'exit prepare');
    }
  });
}

/**
 * tx/confirm for a confirmed `exit`. `refId` is the incident id (manual exit from an incident) or the Guard address
 * (position exit with a Guard). The chain decides, and every chain read happens before the first write (a failed read
 * throws and nothing is stored; the client retries and the whole thing is idempotent):
 * - a Guard whose account is gone is CANCELLED (the exit carried its `cancel`), through the same rule as a cancel confirm;
 * - an incident gets a `tx` timeline event (once per signature) and is resolved only when the owner's balance of the token is
 *   zero at a slot not older than the exit. A partial sale leaves the incident open.
 * 'unknown': refId names nothing of the wallet's. 'cluster': it names something on another cluster (409 cluster_mismatch).
 */
export async function settleExit(d: TradeDeps, a: { wallet: string; refId: string; signature: string; slot: bigint | undefined; cluster: Cluster; timed: <T>(c: { send(): Promise<T> }) => Promise<T> }): Promise<'ok' | 'unknown' | 'cluster'> {
  const inc = Uuid.safeParse(a.refId).success
    ? (await d.db.select({ i: incidents, w: watches }).from(incidents).innerJoin(watches, eq(watches.id, incidents.watchId))
      .where(and(eq(incidents.id, a.refId), eq(watches.wallet, a.wallet))).limit(1))[0]
    : undefined;
  // finished rows count: a repeat of the same confirm must find the row its first run cancelled
  const row = inc?.w ?? (Uuid.safeParse(a.refId).success ? undefined : await rowOf(d.db, a.wallet, a.refId, false));
  if (!row) return 'unknown';
  if (row.cluster !== a.cluster) return 'cluster';
  const rpc = d.rpc(a.cluster);
  const at = { encoding: 'base64', minContextSlot: a.slot } as const;
  let guardGone = false;
  if (row.guardPda && !FINISHED.includes(row.status as never)) {
    const g = (await a.timed(rpc.getAccountInfo(address(row.guardPda), at))).value;
    guardGone = !g || g.owner !== guardProgramId(d.idl, d.programId);
  }
  let emptied = false;
  if (inc && !inc.i.resolvedAt) {
    const mint = address(row.mint);
    const mintAcc = (await a.timed(rpc.getAccountInfo(mint, { encoding: 'base64' }))).value;
    // no mint or no token account: the position is gone, which is a zero balance (a retry would never see anything else)
    const tokenAcc = mintAcc ? (await a.timed(rpc.getAccountInfo(await ata(address(row.wallet), mint, mintAcc.owner as Address), at))).value : null;
    emptied = !tokenAcc || amountAt64(bytesOf(tokenAcc.data as unknown as [string, string])) === 0n;
  }
  await d.db.transaction(async (tx) => {
    if (guardGone) await cancelIfClosed(tx, row, false, clock(d));
    if (!inc) return;
    // the incident row lock serializes concurrent confirms of one signature: the check below and the insert cannot interleave
    await tx.select({ id: incidents.id }).from(incidents).where(eq(incidents.id, inc.i.id)).for('update');
    const seen = await tx.select({ id: incidentEvents.id }).from(incidentEvents)
      .where(and(eq(incidentEvents.incidentId, inc.i.id), eq(incidentEvents.kind, 'tx'), sql`${incidentEvents.data}->>'tx' = ${a.signature}`)).limit(1);
    if (!seen.length) await tx.insert(incidentEvents).values({ incidentId: inc.i.id, kind: 'tx', data: { text: { key: 'event.tx.exit_manual', params: {} }, tx: a.signature } });
    if (emptied) await tx.update(incidents).set({ resolvedAt: clock(d) }).where(and(eq(incidents.id, inc.i.id), sql`${incidents.resolvedAt} is null`));
  });
  return 'ok';
}
