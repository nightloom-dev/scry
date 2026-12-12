import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { DEV_SGT_PREFIX } from './discover.config.js';

export interface RadarRow { mint: string; checks: number; votes: number }
/** A failed database read (answered as 503, not as a CoinGecko problem). */
export class StoreError extends Error {
  constructor(readonly cause: unknown) { super('database unavailable'); }
}

/** Database reads Discover needs; a fake in tests, `pgStore` in production. */
export interface DiscoverStore {
  /** Mints ranked by Seeker-owner checks + votes since `since`. Counts only, never wallets or SGT mints; development SGTs (`dev:` prefix) are excluded. */
  radar(since: Date, limit: number): Promise<RadarRow[]>;
}

export const emptyStore: DiscoverStore = { radar: async () => [] };

export function pgStore(db: PostgresJsDatabase): DiscoverStore {
  return {
    async radar(since, limit) {
      const iso = since.toISOString();
      const rows = await db.execute<{ mint: string; checks: number; votes: number }>(sql`
        select mint, sum(c)::int as checks, sum(v)::int as votes from (
          select mint, 1 as c, 0 as v from xray_views where hour_bucket >= ${iso}::timestamptz and not starts_with(sgt_mint, ${DEV_SGT_PREFIX})
          union all
          select mint, 0, 1 from votes where updated_at >= ${iso}::timestamptz and not starts_with(sgt_mint, ${DEV_SGT_PREFIX})
        ) t group by mint order by sum(c) + sum(v) desc, mint limit ${limit}`);
      return [...rows].map((r) => ({ mint: r.mint, checks: Number(r.checks), votes: Number(r.votes) }));
    },
  };
}
