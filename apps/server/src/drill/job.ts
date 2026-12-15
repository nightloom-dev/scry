// The worker's drill job (leader only). Three phases that never wait for each other: setup (one drill at a time), pulls (all due drills at once,
// each under its own limit) and cleanup. Every step is claimed with one conditional UPDATE, so two passes or two workers never repeat it, and every
// chain call runs under a time limit (config.ts): a hung call fails that call, never a phase. That is also why the "up" marker needs no logic of
// its own: it is written on every tick, and no phase can hang for ever behind it.
import { and, asc, eq, gt, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { Redis } from 'ioredis';
import { within } from '../api/errors.js';
import { deletedDrillWallet } from '../auth/delete-me.js';
import { drills } from '../db/schema.js';
import { objectKey, type Detector } from '../detector/detector.js';
import { DRILL_CHAIN_TIMEOUT, type DrillChain } from './chain.js';
import {
  DRILL_BATCH, DRILL_CHAIN_LIMIT_MS, DRILL_CLEANUP_AFTER_MS, DRILL_CLEANUP_ATTEMPTS, DRILL_FAIL_AFTER_MS, DRILL_LIMITS, DRILL_MAX_PULL_PCT, DRILL_PULL_AT_MS,
  DRILL_PULL_BATCH, DRILL_PULL_RETRIES, DRILL_REQUEST_MAX_AGE_MS, DRILL_RESERVE_CHECK_MS, DRILL_RESERVE_WARN_EVERY_MS, DRILL_RESERVE_WARN_LAMPORTS,
  DRILL_SETUP_NEED_LAMPORTS, DRILL_UP_KEY, DRILL_UP_TTL_MS,
} from './config.js';
import type { DrillPack } from './packs.js';

export type DrillJobDeps = {
  db: PostgresJsDatabase; redis: Pick<Redis, 'set'>; chain: DrillChain; packs: DrillPack[];
  /** Detector.setInsiderData: the drill authority's removal is the creator's own (S1 insider rule). Does nothing for an object the detector does not track. */
  setInsider: Detector['setInsiderData'];
  /** Does the detector track this object (an armed watch on the drill mint has been read)? A drill is pulled only when it does. */
  tracked: (object: string) => boolean;
  /** Re-read the watches now (detector and pool feed); the periodic reread is 15 s, a pull is due 12 s after the start. Asked at most once per pass. */
  reread?: () => Promise<void>;
  log: { warn(o: object, msg: string): void; error(o: object, msg: string): void };
  now?: () => Date; upKey?: string;
  /** Tests: shorter chain limits. */
  limitsMs?: Partial<Record<keyof typeof DRILL_CHAIN_LIMIT_MS, number>>;
};

type Result = { authority?: string; pullState?: string; pullAttempts?: number; cleanupState?: string; cleanupAttempts?: number };
type Row = typeof drills.$inferSelect;
const merge = (patch: object) => sql`coalesce(${drills.result}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`;
const errName = (e: unknown) => ({ errName: (e as Error)?.name ?? 'Error' });
const TIMEOUT = DRILL_CHAIN_TIMEOUT;
const isTimeout = (e: unknown) => (e as Error)?.name === TIMEOUT;
/** A chain call under its limit; a timeout is an error named DrillChainTimeout. */
const limited = <T>(ms: number, what: string, fn: () => Promise<T>): Promise<T> =>
  within(Promise.resolve().then(fn), ms, () => Object.assign(new Error(`${what} timed out`), { name: TIMEOUT }));

export function createDrillJob(d: DrillJobDeps): () => Promise<void> {
  const now = d.now ?? (() => new Date());
  const lim = { ...DRILL_CHAIN_LIMIT_MS, ...d.limitsMs };
  const busy = { setup: false, pull: false, cleanup: false };
  let lastWarn = -Infinity, lastReserve = -Infinity;
  const mark = () => d.redis.set(d.upKey ?? DRILL_UP_KEY, now().toISOString(), 'PX', DRILL_UP_TTL_MS);
  const phase = (k: keyof typeof busy, fn: () => Promise<void>) => async () => {
    if (busy[k]) return;
    busy[k] = true;
    try { await fn(); } finally { busy[k] = false; }
  };

  /** True when this setup may go on. The reserve is read only when there is work, else once a minute (for the low-reserve warning). */
  async function reserveOk(work: boolean): Promise<boolean> {
    const t = now().getTime();
    if (!work && t - lastReserve < DRILL_RESERVE_CHECK_MS) return true;
    lastReserve = t;
    const reserve = await limited(lim.reserve, 'reserve read', () => d.chain.reserveLamports());
    if (reserve < DRILL_RESERVE_WARN_LAMPORTS && t - lastWarn >= DRILL_RESERVE_WARN_EVERY_MS) { lastWarn = t; d.log.warn({ reserveLamports: String(reserve) }, 'drill reserve below 50 SOL'); }
    if (work && reserve < DRILL_SETUP_NEED_LAMPORTS) { d.log.error({ reserveLamports: String(reserve) }, 'drill reserve below what one setup needs'); return false; }
    return true;
  }

  const setups = phase('setup', async () => {
    const t = now().getTime();
    // nobody waits for a row older than the API's wait: it fails without a chain call and costs the wallet nothing
    await d.db.update(drills).set({ status: 'failed' }).where(and(eq(drills.status, 'requested'), lte(drills.createdAt, new Date(t - DRILL_REQUEST_MAX_AGE_MS))));
    const rows = await d.db.select().from(drills).where(eq(drills.status, 'requested')).orderBy(asc(drills.createdAt)).limit(DRILL_BATCH);
    if (!rows.length) { await reserveOk(false).catch((e) => d.log.warn(errName(e), 'drill reserve read failed')); return; }
    for (const r of rows) {
      await mark();
      const [claimed] = await d.db.update(drills).set({ status: 'setting_up' }).where(and(eq(drills.id, r.id), eq(drills.status, 'requested'))).returning({ id: drills.id });
      if (!claimed) continue;
      // the row fails only while it is still ours; a pool the chain made is stored either way (the 24 h cleanup finds it)
      const failRow = (extra: { mint?: string; pool?: string } = {}) => d.db.update(drills).set({
        status: sql`case when ${drills.status} = 'setting_up' then 'failed' else ${drills.status} end`,
        ...(extra.mint || extra.pool ? { drillMint: extra.mint ?? null, drillPool: extra.pool ?? null, result: merge({ fundAttempted: true }) } : {}),
      }).where(eq(drills.id, r.id));
      let attempt: ReturnType<DrillChain['setup']> | undefined;
      try {
        if (!(await reserveOk(true))) { await failRow(); continue; }
        // the faucet drips once per wallet per 24 h; a setup that reached the chain and left a pool may have dripped, which counts
        const [funded] = await d.db.select({ id: drills.id }).from(drills).where(and(
          inArray(drills.wallet, [r.wallet, deletedDrillWallet(r.wallet)]), gt(drills.createdAt, new Date(now().getTime() - DRILL_LIMITS.dayMs)),
          sql`${drills.id} <> ${r.id}`, sql`(${drills.result}->>'fundingTx' is not null or ${drills.result}->>'fundAttempted' = 'true')`)).limit(1);
        await d.db.update(drills).set({ result: merge({ chainCalled: true }) }).where(eq(drills.id, r.id));
        attempt = Promise.resolve().then(() => d.chain.setup({ wallet: r.wallet, fund: !funded }));
        const s = await within(attempt, lim.setup, () => Object.assign(new Error('setup timed out'), { name: TIMEOUT }));
        const [done] = await d.db.update(drills).set({
          drillMint: s.mint, drillPool: s.pool,
          status: sql`case when ${drills.status} = 'setting_up' then 'ready' else ${drills.status} end`,
          result: merge({ symbol: s.symbol, authority: s.authority, fundedLamports: s.fundedLamports, fundingTx: s.fundingTx }),
        }).where(eq(drills.id, r.id)).returning({ id: drills.id });
        if (!done) await limited(lim.cleanup, 'cleanup', () => d.chain.cleanup({ pool: s.pool, mint: s.mint })); // the row is gone: nobody owns the pool
      } catch (e) {
        // the chain's error carries mint, pool and stage (read structurally). stage 'token': the second transaction was never sent, no pool, no drip; stage 'balance': nothing was sent.
        // Any other error that carries a mint or a pool: they may exist, the cleanup must find them and the drip counts as made.
        const x = e as { mint?: unknown; pool?: unknown; stage?: unknown; reason?: unknown };
        d.log.error({ ...errName(e), stage: x.stage, reason: x.reason }, 'drill setup failed');
        await failRow(x.stage === 'token' || x.stage === 'balance' ? {} : { mint: typeof x.mint === 'string' ? x.mint : undefined, pool: typeof x.pool === 'string' ? x.pool : undefined });
        if (isTimeout(e) && attempt) late(r.id, attempt);
      }
    }
  });

  /**
   * The outcome of a setup that outlived its limit. The row is already failed; what the chain made is stored on it (status stays failed) so the 24 h
   * cleanup removes the pool, and the drip counts as made. Never throws, never changes a status, writes only to the still-failed row of that attempt.
   * Limit: if the process stops before the late result, the pool is lost (no recovery).
   */
  function late(id: string, attempt: ReturnType<DrillChain['setup']>): void {
    const store = async (mint: string | undefined, pool: string | undefined, more: object) => {
      const [w] = await d.db.update(drills).set({ drillMint: mint ?? null, drillPool: pool ?? null, result: merge({ fundAttempted: true, ...more }) })
        .where(and(eq(drills.id, id), eq(drills.status, 'failed'), sql`${drills.drillPool} is null`)).returning({ id: drills.id });
      if (!w && pool && mint) await limited(lim.cleanup, 'cleanup', () => d.chain.cleanup({ pool, mint })); // the row moved on: close the pool now
    };
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
    attempt.then(
      (s) => store(s.mint, s.pool, { symbol: s.symbol, authority: s.authority, fundedLamports: s.fundedLamports, fundingTx: s.fundingTx }),
      (e: { mint?: unknown; pool?: unknown; stage?: unknown }) => (e?.stage === 'token' || e?.stage === 'balance' || !(str(e?.mint) || str(e?.pool)) ? undefined : store(str(e.mint), str(e.pool), {})),
    ).catch((e) => d.log.warn(errName(e), 'late drill setup result not stored'));
  }

  async function pull(r: Row): Promise<void> {
    const pack = d.packs.find((p) => p.slug === r.packSlug);
    const [c] = await d.db.update(drills).set({ result: merge({ pullState: 'claimed', pulledAt: now().toISOString() }) })
      .where(and(eq(drills.id, r.id), eq(drills.status, 'running'), sql`coalesce(${drills.result}->>'pullState', '') in ('', 'retry')`)).returning({ result: drills.result });
    if (!c) return;
    const attempts = ((c.result as Result).pullAttempts ?? 0) + 1;
    try {
      if (!pack || !r.drillPool) throw new Error('pack or pool missing');
      const sig = await limited(lim.pull, 'pull', () => d.chain.pullLiquidity({ pool: r.drillPool!, pct: Math.min(pack.pct, DRILL_MAX_PULL_PCT) }));
      await d.db.update(drills).set({ result: merge({ pullState: 'done', pullAttempts: attempts, pullTx: sig }) }).where(eq(drills.id, r.id));
    } catch (e) {
      d.log.warn({ ...errName(e), attempts }, 'drill pull failed');
      // a pull that timed out may have landed: never repeated, and the row stays running (pulledAt = the send time) so a late exit still shows
      // through GET; the 3 minute rule turns it into failed if nothing arrives
      if (isTimeout(e)) { await d.db.update(drills).set({ result: merge({ pullState: 'timeout', pullAttempts: attempts }) }).where(eq(drills.id, r.id)); return; }
      const last = attempts >= DRILL_PULL_RETRIES || !pack;
      await d.db.update(drills).set({ ...(last ? { status: 'failed' } : {}), result: merge({ pullState: last ? 'failed' : 'retry', pullAttempts: attempts }) }).where(eq(drills.id, r.id));
    }
  }

  const pulls = phase('pull', async () => {
    const t = now().getTime();
    const insider = (r: Row) => {
      const authority = (r.result as Result | null)?.authority;
      if (authority) d.setInsider(objectKey('devnet', r.drillMint!), { creator: authority, insiders: { [authority]: 'drill_authority' } });
    };
    // authority of every live drill the detector already tracks (an armed watch on the mint makes it track it)
    for (const r of await d.db.select().from(drills).where(and(inArray(drills.status, ['ready', 'running']), isNotNull(drills.drillMint), gt(drills.createdAt, new Date(t - DRILL_CLEANUP_AFTER_MS))))) {
      if (d.tracked(objectKey('devnet', r.drillMint!))) insider(r);
    }
    const due = await d.db.select().from(drills).where(and(
      eq(drills.status, 'running'), lte(drills.startedAt, new Date(t - DRILL_PULL_AT_MS)), gt(drills.startedAt, new Date(t - DRILL_FAIL_AFTER_MS)),
      sql`coalesce(${drills.result}->>'pullState', '') in ('', 'retry')`)).orderBy(asc(drills.startedAt)).limit(DRILL_PULL_BATCH);
    let reread = false;
    const ready: Row[] = [];
    for (const r of due) {
      const o = objectKey('devnet', r.drillMint!);
      // a pull nobody observes is no drill: the detector must track the mint (and know the authority) first
      if (!d.tracked(o) && !reread && d.reread) { reread = true; await d.reread().catch((e) => d.log.warn(errName(e), 'drill watch reread failed')); }
      if (!d.tracked(o)) continue; // next tick; the 3 minute rule bounds the wait
      insider(r);
      ready.push(r);
    }
    await Promise.all(ready.map((r) => pull(r).catch((e) => d.log.warn(errName(e), 'drill pull step failed'))));
  });

  async function cleanup(r: Row): Promise<void> {
    const before = (r.result as Result | null)?.cleanupAttempts ?? 0;
    const [c] = await d.db.update(drills).set({ result: merge({ cleanupState: 'running', cleanupAttempts: before + 1 }) })
      .where(and(eq(drills.id, r.id), sql`coalesce(${drills.result}->>'cleanupState', '') in ('', 'failed')`, sql`coalesce((${drills.result}->>'cleanupAttempts')::int, 0) = ${before}`)).returning({ id: drills.id });
    if (!c) return;
    try {
      await limited(lim.cleanup, 'cleanup', () => d.chain.cleanup({ pool: r.drillPool!, mint: r.drillMint! }));
      await d.db.update(drills).set({ result: merge({ cleanupState: 'done' }) }).where(eq(drills.id, r.id));
    } catch (e) {
      d.log.warn(errName(e), 'drill cleanup failed');
      await d.db.update(drills).set({ result: merge({ cleanupState: 'failed' }) }).where(eq(drills.id, r.id));
    }
  }

  const cleanups = phase('cleanup', async () => {
    const t = now().getTime();
    const old = await d.db.select().from(drills).where(and(
      isNotNull(drills.drillPool), lte(drills.createdAt, new Date(t - DRILL_CLEANUP_AFTER_MS)),
      sql`coalesce(${drills.result}->>'cleanupState', '') in ('', 'failed')`, sql`coalesce((${drills.result}->>'cleanupAttempts')::int, 0) < ${DRILL_CLEANUP_ATTEMPTS}`)).orderBy(asc(drills.createdAt)).limit(DRILL_BATCH);
    for (const r of old) await cleanup(r);
  });

  return async () => { await mark(); await Promise.all([setups(), pulls(), cleanups()]); };
}
