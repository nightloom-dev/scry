// Flag confirmation job (SPEC 9.4): a danger vote is confirmed when the token lost >= 30% of its liquidity
// or fell >= 70% within 24 h after the vote. Runs every CONFIRM_INTERVAL_MS from the worker.
import { isBase58Pubkey } from '@scry/shared';
import { and, desc, eq, getTableColumns, gt, inArray, isNull, max, notLike, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { within } from '../api/errors.js';
import type { CgClient } from '../cg/client.js';
import { parseMulti, type MultiRow } from '../cg/parse.js';
import { CG_TTL } from '../cg/ttl.js';
import { votes } from '../db/schema.js';
import { excludedVoters } from './exclude.js';
import {
  CONFIRM_LIQUIDITY_LOSS_PCT, CONFIRM_MAX_MINTS, CONFIRM_PRICE_FALL_PCT, CONFIRM_WINDOW_MS, MULTI_BATCH, SYNTHETIC_SGT_KEY_LIKE,
} from './config.js';

export { CONFIRM_INTERVAL_MS } from './config.js';

const BASELINE_TIMEOUT_MS = 2000;
const P_BACKGROUND = 3; // lowest priority: the governor switches P3 off first

/** Price and total USD reserve of tokens (tokens/multi, one call per MULTI_BATCH mints). */
async function readTokens(cg: CgClient, mints: string[], ttlSec: number = CG_TTL.tokensMulti): Promise<Map<string, MultiRow>> {
  const out = new Map<string, MultiRow>();
  for (let i = 0; i < mints.length; i += MULTI_BATCH) {
    const list = mints.slice(i, i + MULTI_BATCH).join(',');
    const r = await cg.get(`/onchain/networks/solana/tokens/multi/${list}`, {}, { ttlSec, priority: P_BACKGROUND });
    for (const t of parseMulti(r.data, isBase58Pubkey)) out.set(t.address, t);
  }
  return out;
}

/** Baseline stored with a vote: one cached call, best effort (null = unknown; the job takes its first reading instead). */
export async function voteBaseline(cg: CgClient | undefined, mint: string): Promise<{ price: number | null; liquidity: number | null }> {
  if (!cg || !isBase58Pubkey(mint)) return { price: null, liquidity: null };
  try {
    const t = (await within(readTokens(cg, [mint], 0) /* fresh: a cached pre-crash value would become the baseline */, BASELINE_TIMEOUT_MS)).get(mint);
    return { price: t?.priceUsd ?? null, liquidity: t?.reserveUsd ?? null };
  } catch { return { price: null, liquidity: null }; }
}

/** `now` is lower than `base` by at least `pct` percent (integers stay exact: no division). */
const fellBy = (base: number | null, now: number | null | undefined, pct: number) =>
  base !== null && base > 0 && now != null && (base - now) * 100 >= pct * base;

/**
 * Liquidity pulled by at least CONFIRM_LIQUIDITY_LOSS_PCT, not counting what the price move explains. In a constant-product pool
 * the USD reserve moves with sqrt(price) when nobody adds or removes liquidity, so the flag needs
 * r1 / (r0 * sqrt(p1/p0)) <= 1 - L, written without sqrt or division: 10000 * r1^2 * p0 <= (100 - L)^2 * r0^2 * p1.
 * Skipped when a price is missing or not positive (the price rule covers a price near zero).
 */
const liquidityPulled = (r0: number | null, p0: number | null, r1: number | null | undefined, p1: number | null | undefined) =>
  r0 !== null && r0 > 0 && p0 !== null && p0 > 0 && r1 != null && r1 >= 0 && p1 != null && p1 > 0
  && 10_000 * r1 * r1 * p0 <= (100 - CONFIRM_LIQUIDITY_LOSS_PCT) ** 2 * r0 * r0 * p1;

/**
 * One pass. Open flag = real-SGT danger vote, not confirmed, cast less than CONFIRM_WINDOW_MS ago.
 * Looks at the distinct tokens of open flags, newest flag first, at most CONFIRM_MAX_MINTS; every open flag of a fetched token is evaluated.
 * CoinGecko cost: ceil(tokens / MULTI_BATCH) `tokens/multi` calls, at most 3: 1 flag -> 1, 10 flags -> 1, 100 flags -> 2 (fewer when flags share a token).
 * A vote without a stored baseline gets the first reading as its baseline and is not confirmed on that pass.
 */
export async function confirmFlags(d: { db: PostgresJsDatabase; cg: CgClient; now?: () => Date; log?: { warn(o: object, msg: string): void } }): Promise<{ open: number; confirmed: number }> {
  const now = d.now?.() ?? new Date();
  const openFlags = and(eq(votes.label, 'danger'), isNull(votes.confirmedAt), notLike(votes.sgtMint, SYNTHETIC_SGT_KEY_LIKE),
    gt(votes.updatedAt, new Date(now.getTime() - CONFIRM_WINDOW_MS)));
  const newest = max(votes.updatedAt);
  const found = await d.db.select({ mint: votes.mint }).from(votes).where(openFlags).groupBy(votes.mint).orderBy(desc(newest)).limit(CONFIRM_MAX_MINTS + 1);
  if (found.length > CONFIRM_MAX_MINTS) d.log?.warn({ max: CONFIRM_MAX_MINTS }, 'flag confirmation: more open tokens than one pass reads; the oldest wait');
  const mints = found.slice(0, CONFIRM_MAX_MINTS).map((r) => r.mint).filter(isBase58Pubkey);
  if (!mints.length) return { open: 0, confirmed: 0 };
  // `updated_at` is read as epoch microseconds: a JavaScript Date keeps only milliseconds, so it could never match the column again
  const micros = sql<string>`(extract(epoch from ${votes.updatedAt}) * 1000000)::bigint::text`;
  const open = await d.db.select({ ...getTableColumns(votes), micros }).from(votes).where(and(openFlags, inArray(votes.mint, mints)));
  const read = await readTokens(d.cg, mints);
  // SPEC 9.2: a flag of the token's creator or of an insider is never confirmed (and so never offered for tips)
  const excluded = new Map(await Promise.all(mints.map(async (m) => [m, new Set(await excludedVoters(d.db, m))] as const)));
  let confirmed = 0;
  for (const v of open) {
    const t = read.get(v.mint);
    if (!t || excluded.get(v.mint)?.has(v.wallet)) continue;
    // the row is only touched if it is still the same vote (a re-vote changes updated_at)
    const same = and(eq(votes.sgtMint, v.sgtMint), eq(votes.mint, v.mint), sql`(extract(epoch from ${votes.updatedAt}) * 1000000)::bigint::text = ${v.micros}`, isNull(votes.confirmedAt));
    const basePrice = v.priceAtVote === null ? null : Number(v.priceAtVote);
    if (basePrice === null && v.liquidityAtVote === null) {
      if (t.priceUsd !== null || t.reserveUsd !== null) {
        await d.db.update(votes).set({ priceAtVote: t.priceUsd === null ? null : String(t.priceUsd), liquidityAtVote: t.reserveUsd }).where(same).returning({ id: votes.id });
      }
      continue;
    }
    if (liquidityPulled(v.liquidityAtVote, basePrice, t.reserveUsd, t.priceUsd) || fellBy(basePrice, t.priceUsd, CONFIRM_PRICE_FALL_PCT)) {
      confirmed += (await d.db.update(votes).set({ confirmedAt: now }).where(same).returning({ id: votes.id })).length; // rows really updated
    }
  }
  return { open: open.length, confirmed };
}
