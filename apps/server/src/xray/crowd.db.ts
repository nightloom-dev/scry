// The database side of the verdict's Crowd Radar (kept apart from crowd.ts: it imports the radar module, which imports the CoinGecko parsers).
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { within } from '../api/errors.js';
import { radarSummary } from '../radar/radar.js';
import type { RadarReader } from './crowd.js';
import { iso } from './parse.js';

/** The radar of a token: arrived, or 'failed' (database error or late). The votes of the creator and of insiders are left out. */
export const radarFromDb = (db: PostgresJsDatabase): RadarReader => async (mint, budgetMs, now) => {
  try { return { v: await within(radarSummary(db, mint), budgetMs), at: iso(now) }; } catch { return 'failed'; }
};
