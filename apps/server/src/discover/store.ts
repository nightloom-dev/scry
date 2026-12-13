import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { SYNTHETIC_SGT_KEY_LIKE } from '../radar/config.js';
import { radarVotes } from '../radar/radar.js';

export interface RadarRow { mint: string; checks: number; votes: number }
/** A failed database read (answered as 503, not as a CoinGecko problem). */
export class StoreError extends Error {
  constructor(readonly cause: unknown) { super('database unavailable'); }
}

/** Database reads Discover needs; a fake in tests, `pgStore` in production. */
export interface DiscoverStore {
  /** Mints ranked by Seeker-owner checks + votes since `since`. Counts only, never wallets or SGT mints; synthetic keys (containing `:`: unweighted votes, `DEV_KEY_PREFIX` rows) are excluded. */
  radar(since: Date, limit: number): Promise<RadarRow[]>;
  /** Crowd Radar votes (real SGTs, creator and insiders left out) for a list of mints, one batched read; absent = no database, R19 not asked. */
  radarVotes?(mints: string[]): Promise<Map<string, { danger: number; clone: number; safe: number }>>;
}

export const emptyStore: DiscoverStore = { radar: async () => [] };

export function pgStore(db: PostgresJsDatabase): DiscoverStore {
  return {
    radarVotes: (mints) => radarVotes(db, mints),
    async radar(since, limit) {
      const iso = since.toISOString();
      const rows = await db.execute<{ mint: string; checks: number; votes: number }>(sql`
        select mint, sum(c)::int as checks, sum(v)::int as votes from (
          select mint, 1 as c, 0 as v from xray_views where hour_bucket >= ${iso}::timestamptz and sgt_mint not like ${SYNTHETIC_SGT_KEY_LIKE}
          union all
          select mint, 0, 1 from votes where updated_at >= ${iso}::timestamptz and sgt_mint not like ${SYNTHETIC_SGT_KEY_LIKE}
        ) t group by mint order by sum(c) + sum(v) desc, mint limit ${limit}`);
      return [...rows].map((r) => ({ mint: r.mint, checks: Number(r.checks), votes: Number(r.votes) }));
    },
  };
}
