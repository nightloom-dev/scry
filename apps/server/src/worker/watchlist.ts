import { notInArray, eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { drills, tokenIndex, watches } from '../db/schema.js';
import type { WatchRow } from '../detector/detector.js';

/** Active watches (not EXECUTED/CANCELLED) with the symbol and the drill flag the alarm needs. Re-read on WATCH_REREAD_MS. */
export async function loadWatches(db: PostgresJsDatabase): Promise<WatchRow[]> {
  const rows = await db.select({ w: watches, symbol: tokenIndex.symbol, drill: drills.id }).from(watches)
    .leftJoin(tokenIndex, eq(tokenIndex.mint, watches.mint)).leftJoin(drills, eq(drills.drillMint, watches.mint))
    .where(notInArray(watches.status, ['EXECUTED', 'CANCELLED']));
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.w.id) && seen.add(r.w.id)).map(({ w, symbol, drill }) => ({
    id: w.id, wallet: w.wallet, mint: w.mint, pool: w.pool, cluster: w.cluster as WatchRow['cluster'], dex: w.dex, mode: w.mode,
    sensitivity: w.sensitivity, status: w.status, protectedAmount: w.protectedAmount, symbol, drill: drill !== null,
  }));
}
