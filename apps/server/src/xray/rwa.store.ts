// The RWA allow-list (table `rwa_mints`, SPEC 5.8 p.1). Behind an interface so routes are testable without Postgres.
import { eq, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { rwaMints } from '../db/schema.js';

export type RwaRow = { mint: string; rwaId: string; issuerId: string; symbol: string | null; updatedAt: string };
export interface RwaStore {
  byMint(mint: string): Promise<RwaRow | null>;
  /** Rows of an asset, matched by `rwa_id` case-insensitively. */
  byAsset(rwaId: string): Promise<RwaRow[]>;
}

const row = (r: typeof rwaMints.$inferSelect): RwaRow => ({ mint: r.mint, rwaId: r.rwaId, issuerId: r.issuerId, symbol: r.symbol, updatedAt: r.updatedAt.toISOString() });

export const drizzleRwaStore = (db: PostgresJsDatabase): RwaStore => ({
  async byMint(mint) {
    const r = await db.select().from(rwaMints).where(eq(rwaMints.mint, mint)).limit(1);
    return r[0] ? row(r[0]) : null;
  },
  async byAsset(rwaId) {
    return (await db.select().from(rwaMints).where(sql`lower(${rwaMints.rwaId}) = lower(${rwaId})`)).map(row);
  },
});
