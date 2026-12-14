// What the Discover feed `lp_dumps` last showed for a mint: the fast verdict reads it instead of recomputing the removal (scry-9t0.98).
import type { CgClient } from '../cg/client.js';
import { LP_WINDOW_SEC } from '../discover/discover.config.js';

/** The card as the feed built it: `pct`/`level` as shown, `at` when the feed was built, `usd` removed and `lastMs` (its last event) for the fact text. */
export type LpFlag = { pct: number; level: 'DANGER' | 'CAUTION'; at: string; usd: number; lastMs: number };

const keyOf = (mint: string) => `lp:${mint}`;

/** The feed writes one per mint it shows; it lives as long as the feed's own window (a removal stays a warning for that hour, whatever the feed's cache entry does). */
export const writeLpFlag = (cg: Pick<CgClient, 'putNote'>, mint: string, f: LpFlag): Promise<unknown> => cg.putNote(keyOf(mint), f, LP_WINDOW_SEC);

/** The one reader of every fast verdict (X-ray, buy check, quick chip): one cache read, no CoinGecko call. */
export async function readLpFlag(cg: Pick<CgClient, 'getNote'> | undefined, mint: string): Promise<LpFlag | undefined> {
  const v = (await cg?.getNote(keyOf(mint))) as Partial<LpFlag> | undefined;
  return v && typeof v.pct === 'number' && (v.level === 'DANGER' || v.level === 'CAUTION') && typeof v.at === 'string' && Number.isFinite(Date.parse(v.at))
    && typeof v.usd === 'number' && typeof v.lastMs === 'number' ? (v as LpFlag) : undefined;
}
