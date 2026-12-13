// The database side of the verdict's Crowd Radar (kept apart from crowd.ts: it imports the radar module, which imports the CoinGecko parsers).
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { within } from '../api/errors.js';
import { radarSummary, radarVotes } from '../radar/radar.js';
import type { CrowdVotes, RadarReader } from './crowd.js';
import { iso } from './parse.js';
import type { Slot } from './sink.js';

/** The radar of a token: arrived, or 'failed' (database error or late). The votes of the creator and of insiders are left out. */
export const radarFromDb = (db: PostgresJsDatabase): RadarReader => async (mint, budgetMs, now) => {
  try { return { v: await within(radarSummary(db, mint), budgetMs), at: iso(now) }; } catch { return 'failed'; }
};

/** The R19 slots for a list of mints in one batched read (`radarVotes`): all `failed` when the read fails or is late. Database only. */
export async function crowdSlots(db: PostgresJsDatabase, mints: string[], budgetMs: number, now: number): Promise<Map<string, Slot<CrowdVotes>>> {
  const at = iso(now);
  try {
    const v = await within(radarVotes(db, mints), budgetMs);
    return new Map(mints.map((m): [string, Slot<CrowdVotes>] => [m, v.has(m) ? { v: { votes: v.get(m)! }, at } : 'failed']));
  } catch { return new Map(mints.map((m): [string, Slot<CrowdVotes>] => [m, 'failed'])); }
}
