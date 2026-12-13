// SPEC 8.2: the API half of the drill. The API holds no key: setup is a row the worker's drill job finishes (drill/job.ts).
import { routes } from '@scry/shared';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { fail } from '../api/errors.js';
import { Uuid } from '../api/ids.js';
import { drills, watches } from '../db/schema.js';
import { deletedDrillWallet } from '../auth/delete-me.js';
import { DRILL_FAILED_GAP_MS, DRILL_LIMITS, DRILL_SETUP_POLL_MS, DRILL_SETUP_WAIT_MS, DRILL_UP_KEY } from './config.js';
import { pickPack, type DrillPack } from './packs.js';
import { drillView, visible, type DrillRow } from './view.js';

type Hook = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
export type DrillRouteDeps = {
  db: PostgresJsDatabase; redis: Pick<Redis, 'get'>; auth: Hook;
  packs: DrillPack[]; packSlug?: string;
  now?: () => Date; waitMs?: number; pollMs?: number; upKey?: string;
};

export async function drillRoutes(app: FastifyInstance, d: DrillRouteDeps) {
  const now = d.now ?? (() => new Date());
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const pack = pickPack(d.packs, d.packSlug);
  const unavailable = (reply: FastifyReply) => fail(reply, 503, 'drill_unavailable', 'the drill is not available right now');
  const get = (id: string) => d.db.select().from(drills).where(eq(drills.id, id)).then((r) => r[0]);
  const packOf = (r: DrillRow) => d.packs.find((p) => p.slug === r.packSlug);

  const setupR = routes.drillSetup;
  app.route({ method: setupR.method, url: setupR.path, preHandler: d.auth, handler: async (req, reply) => {
    const body = setupR.body.safeParse(req.body);
    if (!body.success) return fail(reply, 400, 'bad_request', 'invalid body');
    const wallet = body.data.wallet;
    if (wallet !== req.wallet) return fail(reply, 403, 'wallet_mismatch', 'wallet does not match the token');
    // no usable pack, or no worker running the drill job: nothing would ever set the drill up
    const up = await d.redis.get(d.upKey ?? DRILL_UP_KEY).catch(() => null);
    if (!pack || !up) return unavailable(reply);

    // limits and the insert under one per-wallet lock: parallel setups of a wallet cannot all pass the check
    const t = now();
    const made = await d.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'drill:' + wallet}, 0))`);
      // the rows of this wallet and of its deleted key (a deleted and re-created account inherits its limits). A failed row the chain never
      // touched cost nothing and is free; a failed row that reached the chain counts toward the cap but only imposes a short gap.
      const rows = await tx.select({ at: drills.createdAt, failed: sql<boolean>`${drills.status} = 'failed'`, chain: sql<boolean>`coalesce(${drills.result}->>'chainCalled', '') = 'true'` }).from(drills)
        .where(and(inArray(drills.wallet, [wallet, deletedDrillWallet(wallet)]), gt(drills.createdAt, new Date(t.getTime() - DRILL_LIMITS.dayMs))))
        .orderBy(sql`${drills.createdAt} desc`);
      const counted = rows.filter((r) => !r.failed || r.chain);
      const gapEnds = counted.map((r) => r.at.getTime() + (r.failed ? DRILL_FAILED_GAP_MS : DRILL_LIMITS.gapMs)).filter((e) => e > t.getTime());
      const capEnd = counted.length >= DRILL_LIMITS.perDay ? counted[DRILL_LIMITS.perDay - 1]!.at.getTime() + DRILL_LIMITS.dayMs : undefined;
      const until = Math.max(...gapEnds, capEnd ?? 0); // retry after the later of the gap and the daily cap
      if (until > 0) return { retryS: Math.max(1, Math.ceil((until - t.getTime()) / 1000)) };
      const [row] = await tx.insert(drills).values({ wallet, packSlug: pack.slug, status: 'requested', createdAt: t }).returning({ id: drills.id });
      return { id: row!.id };
    });
    if ('retryS' in made) {
      void reply.header('retry-after', String(made.retryS));
      return fail(reply, 429, 'rate_limited', `one drill per 10 minutes and ${DRILL_LIMITS.perDay} per day, retry in ${made.retryS} s`);
    }

    const waitMs = d.waitMs ?? DRILL_SETUP_WAIT_MS, step = d.pollMs ?? DRILL_SETUP_POLL_MS, started = Date.now();
    let row = await get(made.id);
    while (row && ['requested', 'setting_up'].includes(row.status) && Date.now() - started < waitMs) { await sleep(step); row = await get(made.id); }
    if (row && ['requested', 'setting_up'].includes(row.status)) {
      // nobody answered in time: fail the row so the worker never finishes it for nobody (it may have just finished)
      await d.db.update(drills).set({ status: 'failed' }).where(and(eq(drills.id, made.id), inArray(drills.status, ['requested', 'setting_up'])));
      row = await get(made.id);
    }
    if (!row || row.status !== 'ready' || !row.drillMint || !row.drillPool) return unavailable(reply);
    const res = row.result as { symbol: string; fundedLamports: string; fundingTx: string | null };
    return setupR.response.parse({
      drillId: row.id, mint: row.drillMint, symbol: res.symbol, pool: row.drillPool,
      pack: { id: pack.slug, title: pack.title, incidentDate: pack.incidentDate, sourceSymbol: pack.sourceSymbol, dex: pack.dex },
      fundedLamports: res.fundedLamports, fundingTx: res.fundingTx,
    });
  } });

  /** The drill of the caller; anything else (unknown id, another wallet, a row not set up) is the same 404. */
  const own = async (req: FastifyRequest, reply: FastifyReply) => {
    const id = Uuid.safeParse((req.params as { id: string }).id);
    const row = id.success ? await get(id.data) : undefined;
    if (!row || row.wallet !== req.wallet || !visible(row)) { void fail(reply, 404, 'not_found', 'drill not found'); return undefined; }
    return row;
  };

  const startR = routes.drillStart;
  app.route({ method: startR.method, url: startR.path, preHandler: d.auth, handler: async (req, reply) => {
    const row = await own(req, reply);
    if (!row) return reply;
    if (row.status === 'ready') {
      const [armed] = await d.db.select({ id: watches.id }).from(watches)
        .where(and(eq(watches.wallet, row.wallet), eq(watches.mint, row.drillMint!), eq(watches.cluster, 'devnet'), eq(watches.mode, 'auto'), eq(watches.status, 'ARMED'))).limit(1);
      if (!armed) return fail(reply, 409, 'drill_not_armed', 'arm the escape hatch on the drill token first');
      await d.db.update(drills).set({ status: 'running', startedAt: now() }).where(and(eq(drills.id, row.id), eq(drills.status, 'ready'))); // a repeat or a race changes nothing
    }
    return startR.response.parse(await drillView(d.db, (await get(row.id))!, packOf(row), now()));
  } });

  const getR = routes.drill;
  app.route({ method: getR.method, url: getR.path, preHandler: d.auth, handler: async (req, reply) => {
    const row = await own(req, reply);
    return row ? getR.response.parse(await drillView(d.db, row, packOf(row), now())) : reply;
  } });
}
