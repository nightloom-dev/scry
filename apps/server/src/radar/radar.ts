// Crowd Radar: POST /v1/radar/votes, GET /v1/radar/token/:mint (SPEC 9.2, AC-24).
import { Address, routes } from '@scry/shared';
import type { z } from 'zod';
import { and, count, desc, eq, gte, isNotNull, notInArray, notLike, or, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { Redis } from 'ioredis';
import { fail } from '../api/errors.js';
import type { CgClient } from '../cg/client.js';
import { hourlyHit } from '../api/rate-limit.js';
import { votes, xrayViews } from '../db/schema.js';
import { voteBaseline } from './confirm.js';
import { excludedVoters, excludedVotersMany, isCreator } from './exclude.js';
import { CHECKS_LONG_MS, SYNTHETIC_SGT_KEY_LIKE, UNWEIGHTED_PREFIX, VOTES_PER_SGT_HOUR } from './config.js';

const publicVotes = (mint: string, excluded: string[] = []) =>
  and(eq(votes.mint, mint), notLike(votes.sgtMint, SYNTHETIC_SGT_KEY_LIKE), excluded.length ? notInArray(votes.wallet, excluded) : undefined);

/**
 * Public summary of a token: only real SGTs count. Every key containing ':' is excluded: unweighted
 * votes (UNWEIGHTED_PREFIX) and the old development rows (`DEV_KEY_PREFIX`), which need no migration
 * (development data only). Votes of the token's insider set and creator (`insider_sets`, database only) are
 * left out (SPEC 9.2 anti-abuse); with no insider set nothing is excluded.
 */
export async function radarSummary(db: PostgresJsDatabase, mint: string): Promise<z.infer<typeof routes.radarToken.response>> {
  const excluded = await excludedVoters(db, mint);
  const pv = publicVotes(mint, excluded);
  const since = (ms: number) => new Date(Date.now() - ms);
  // hour buckets are truncated: "1h" = the current and the previous bucket (a window of one to two hours),
  // so the counter does not fall to zero at the start of every hour
  const prevBucket = sql`date_trunc('hour', now() - interval '1 hour')`;
  const views = and(eq(xrayViews.mint, mint), notLike(xrayViews.sgtMint, SYNTHETIC_SGT_KEY_LIKE));
  const [byLabel, [saving], [h1], [h24], flags] = await Promise.all([
    db.select({ label: votes.label, n: count() }).from(votes).where(pv).groupBy(votes.label),
    db.select({ n: count() }).from(votes).where(and(pv, eq(votes.label, 'danger'), isNotNull(votes.confirmedAt))),
    db.select({ n: count() }).from(xrayViews).where(and(views, gte(xrayViews.hourBucket, prevBucket))),
    db.select({ n: sql<number>`count(distinct ${xrayViews.sgtMint})`.mapWith(Number), rows: count() }).from(xrayViews).where(and(views, gte(xrayViews.hourBucket, since(CHECKS_LONG_MS)))),
    // ADR-0011: the latest confirmed flags, for tips; the author stays hidden
    db.select({ id: votes.id, confirmedAt: votes.confirmedAt }).from(votes)
      .where(and(pv, eq(votes.label, 'danger'), isNotNull(votes.confirmedAt))).orderBy(desc(votes.confirmedAt)).limit(5),
  ]);
  const n = (label: string) => byLabel.find((r) => r.label === label)?.n ?? 0;
  return routes.radarToken.response.parse({
    mint, checks1h: h1!.n, checks24h: h24!.rows, sgtCheckers24h: h24!.n,
    votes: { danger: n('danger'), clone: n('clone'), safe: n('safe') }, savingFlags: saving!.n,
    // absent (not empty) when there is none, as before ADR-0011
    ...(flags.length ? { savingFlagIds: flags.map((f) => ({ id: f.id, confirmedAt: f.confirmedAt!.toISOString() })) } : {}),
  });
}

/**
 * Votes of real SGTs for a LIST of mints, the same rules as `radarSummary` (same `publicVotes`, same `excludedVoters` rule):
 * two statements for the whole list (insider sets, then votes), however many mints. Every asked mint is in the map (zeros when no votes).
 */
export async function radarVotes(db: PostgresJsDatabase, mints: string[]): Promise<Map<string, { danger: number; clone: number; safe: number }>> {
  const list = [...new Set(mints)];
  const out = new Map(list.map((m) => [m, { danger: 0, clone: 0, safe: 0 }]));
  if (!list.length) return out;
  const ex = await excludedVotersMany(db, list);
  const rows = await db.select({ mint: votes.mint, label: votes.label, n: count() }).from(votes)
    .where(or(...list.map((m) => publicVotes(m, ex.get(m)))))
    .groupBy(votes.mint, votes.label);
  for (const r of rows) if (r.label === 'danger' || r.label === 'clone' || r.label === 'safe') out.get(r.mint)![r.label] = r.n;
  return out;
}

export type RadarOpts = {
  installAuth: preHandlerAsyncHookHandler;
  voteAuth: preHandlerAsyncHookHandler;
  /** Finds the wallet's SGT when the vote guard (auth kind `jwt`) did not put one on the request. */
  resolveSgt: (wallet: string, log: FastifyRequest['log']) => Promise<{ ok: true; mint: string | null } | { ok: false }>;
  /** Absent = no database wired: both routes refuse everything. */
  deps?: { db: PostgresJsDatabase; redis: Redis; prefix?: string };
  /** Optional: with it a danger vote stores the token's price and liquidity at vote time (SPEC 9.4 baseline). */
  cg?: CgClient;
};

export async function radarRoutes(app: FastifyInstance, opts: RadarOpts) {
  const { deps } = opts;
  const down = (reply: FastifyReply) =>
    fail(reply, 503, 'unavailable', 'radar not available');

  const rv = routes.radarVote;
  app.route({
    method: rv.method, url: rv.path, preHandler: opts.voteAuth,
    handler: async (req, reply) => {
      if (!deps) return down(reply);
      const mint = Address.safeParse((req.body as { mint?: unknown } | null)?.mint);
      if (!mint.success) return fail(reply, 400, 'invalid_mint', 'mint is not a valid address');
      const body = rv.body.safeParse(req.body);
      if (!body.success) return fail(reply, 400, 'bad_request', 'invalid body');
      // identity comes from the verified session, never from the body
      const wallet = req.wallet;
      if (!wallet) return fail(reply, 401, 'unauthorized', 'invalid or expired token');
      let sgtMint = req.sgt?.mint ?? null;
      if (!sgtMint) {
        const r = await opts.resolveSgt(wallet, req.log);
        // a failed check is never recorded as an unweighted vote
        if (!r.ok) return fail(reply, 503, 'rpc_unavailable', 'could not read SGT mints');
        sgtMint = r.mint;
      }
      const k = `${deps.prefix ?? 'scry:'}rl:vote:${sgtMint ?? `${UNWEIGHTED_PREFIX}${wallet}`}`;
      if (await hourlyHit(deps.redis, k) > VOTES_PER_SGT_HOUR) return fail(reply, 429, 'rate_limited', 'too many votes');
      // SPEC 9.2: the token's creator votes as an unweighted wallet (never counted, confirmed or tipped); an unreadable info = accepted as usual.
      // Asked after the rate limit, so a refused vote costs no token info call. An older weighted vote of the creator is removed.
      const heldSgt = sgtMint;
      if (heldSgt && await isCreator(opts.cg, body.data.mint, wallet)) {
        sgtMint = null;
        await deps.db.delete(votes).where(and(eq(votes.sgtMint, heldSgt), eq(votes.mint, body.data.mint), eq(votes.wallet, wallet)));
      }
      const weighted = sgtMint !== null;
      const key = sgtMint ?? `${UNWEIGHTED_PREFIX}${wallet}`;
      // the baseline of flag confirmation; unknown (null) is filled by the job's first reading
      const base = body.data.label === 'danger' && weighted ? await voteBaseline(opts.cg, body.data.mint) : { price: null, liquidity: null };
      // one row per (sgt_mint, mint): the primary key plus an upsert, so parallel repeats cannot add rows
      await deps.db.insert(votes).values({ sgtMint: key, mint: body.data.mint, label: body.data.label, wallet,
        priceAtVote: base.price === null ? null : String(base.price), liquidityAtVote: base.liquidity })
        .onConflictDoUpdate({
          target: [votes.sgtMint, votes.mint],
          // a changed label is a new vote: an earlier confirmation does not carry over
          set: {
            confirmedAt: sql`case when ${votes.label} = excluded.label then ${votes.confirmedAt} else null end`,
            label: sql`excluded.label`, wallet: sql`excluded.wallet`, updatedAt: sql`now()`,
            // every vote restarts the 24 h window, so its baseline restarts too
            priceAtVote: sql`excluded.price_at_vote`, liquidityAtVote: sql`excluded.liquidity_at_vote`,
          },
        });
      return reply.send(rv.response.parse({ weighted }));
    },
  });

  const rt = routes.radarToken;
  app.get<{ Params: { mint: string } }>(rt.path, { preHandler: opts.installAuth }, async (req, reply) => {
    if (!deps) return down(reply);
    const mint = Address.safeParse(req.params.mint);
    if (!mint.success) return fail(reply, 400, 'invalid_mint', 'mint is not a valid address');
    return reply.send(await radarSummary(deps.db, mint.data));
  });
}
