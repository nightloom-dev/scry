// Daily refresh of the RWA allow-list (table `rwa_mints`, SPEC 5.8 p.1): `rwas/list`, then `rwas/{id}` per asset, Solana mint at `tokens[].platforms.solana` (S4, live).
import { gte, inArray, lt, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { Redis } from 'ioredis';
import { within } from '../api/errors.js';
import { CgError, type CgClient } from '../cg/client.js';
import { CG_TTL } from '../cg/ttl.js';
import { rwaMints } from '../db/schema.js';
import { STOCKS_REQUEST, stockHints } from '../discover/filters.js';
import { isObj, str } from '../xray/parse.js';
import { RWA_ASSET_QUERY, rwaAttrsOf, rwaTokensOf } from '../xray/rwa.js';
import { errName } from '../api/log.js';

export const RWA_REFRESH_MS = 86_400_000;
/** The live list has 1913 assets and gives no hint which have a Solana token, so one pass reads at most this many `rwas/{id}` (plus the list); the next pass continues after the last asset read. */
export const RWA_MAX_ASSET_CALLS = 300;
/** While the first full cycle is still being filled a pass reads this many assets (about 360 calls an hour at the catch-up interval, the whole list in about 5.5 hours): the governor's linear pace is not outrun. */
export const RWA_CATCHUP_ASSET_CALLS = 60;
/** Until the first full cycle has completed (or while the table is empty) the next pass comes this soon, afterwards one pass per RWA_REFRESH_MS. */
export const RWA_CATCHUP_INTERVAL_MS = 600_000;
export const RWA_CALL_MS = 8_000;
/** Lowest priority the client has: a refresh never takes credits from the detector or X-Ray. */
const PRIORITY = 3;
export const RWA_STATE_KEY = 'scry:rwa:refresh';

type Row = typeof rwaMints.$inferInsert;
/** Most assets a pass reads out of order because the `stocks` feed shows their token (while the first cycle is not complete). */
export const RWA_HINT_MAX = 20;
type State = { after: string; cycleStart: string; /** a cycle has completed at least once */ full?: boolean; /** ids read out of order this cycle (from the stocks feed) */ hinted?: string[] };

export type RwaJobDeps = {
  db: PostgresJsDatabase; redis: Pick<Redis, 'get' | 'set'>; cg: Pick<CgClient, 'get'>;
  log: { info(o: object, m: string): void; warn(o: object, m: string): void };
  now?: () => Date; maxAssetCalls?: number;
  /** Injected in tests; defaults to setTimeout. */
  timer?: { set(fn: () => void, ms: number): unknown; clear(h: unknown): void };
};

/**
 * One pass. State (last asset id read, start of the cycle) lives in Redis. A cycle is one walk over the sorted asset ids,
 * `maxAssetCalls` per pass. Rows are upserted as they are read; rows of the table that the cycle did not touch are deleted
 * only when a pass reached the end of the list with every call successful, and never when the cycle found no mint at all.
 */
export function createRwaJob(d: RwaJobDeps) {
  const now = d.now ?? (() => new Date());
  let running = false, gen = 0, loadedFull = false; // loadedFull: the last pass loaded a cursor that shows a completed first cycle
  const load = async (): Promise<State | null> => {
    const raw = await d.redis.get(RWA_STATE_KEY); // a Redis error is a failed pass, never "no cursor"
    try { const s = JSON.parse(raw ?? 'null') as Partial<State> | null; return s && typeof s.after === 'string' && typeof s.cycleStart === 'string' ? ({ after: s.after, cycleStart: s.cycleStart, full: s.full === true, hinted: Array.isArray(s.hinted) ? s.hinted.filter((x): x is string => typeof x === 'string') : [] }) : null; } catch { return null; }
  };
  const get = (path: string, q: Record<string, string | number | boolean>) => within(d.cg.get(path, q, { ttlSec: CG_TTL.rwa, priority: PRIORITY }), RWA_CALL_MS).then((r) => r.data);

  /** One pass; returns the delay until the next one. */
  async function run(): Promise<number> {
    if (running) return RWA_CATCHUP_INTERVAL_MS; // an earlier pass is still winding down (stop then begin)
    running = true; loadedFull = false;
    const g = gen, stale = () => g !== gen;
    let firstCycle = false, delay: number | undefined, calls = 0, assets = 0, upserted = 0, deleted = 0, refused = 0, skipped = 0, failed = false;
    try {
      const state: State = (await load()) ?? { after: '', cycleStart: now().toISOString() };
      loadedFull = state.full === true;
      firstCycle = !loadedFull;
      const cap = d.maxAssetCalls ?? (state.full ? RWA_MAX_ASSET_CALLS : RWA_CATCHUP_ASSET_CALLS);
      const rows = new Map<string, Row>(), keep = new Set<string>();
      let last = state.after, done = false;
      const readHints: string[] = [];
      try {
        calls++;
        const list = await get('/rwas/list', {});
        if (!Array.isArray(list)) throw new Error('rwas/list is not an array');
        const all = [...new Set(list.flatMap((x) => (isObj(x) && str(x.id) ? [str(x.id)!] : [])))].sort();
        // First cycle only: assets whose symbol is that of a stock the `stocks` feed shows (cached or one priority-3 call, the feed's own key) are read first, outside the pace.
        // The list has no mints, so the symbol (`TSLAx` -> `TSLA`) finds the asset; `rwas/{id}` still decides what is listed.
        const hints = new Set<string>();
        if (!state.full) {
          const feed = await within(d.cg.get(STOCKS_REQUEST.path, STOCKS_REQUEST.query, { ttlSec: STOCKS_REQUEST.ttlSec, priority: PRIORITY }), RWA_CALL_MS).then((r) => r.data, () => null);
          const bySymbol = new Map<string, string[]>();
          for (const x of list) if (isObj(x) && str(x.id) && str(x.symbol)) bySymbol.set(str(x.symbol)!.toLowerCase(), [...(bySymbol.get(str(x.symbol)!.toLowerCase()) ?? []), str(x.id)!]);
          for (const h of stockHints(feed)) {
            for (const sym of [h.symbol, h.symbol.replace(/x$/i, '')]) for (const id of bySymbol.get(sym.toLowerCase()) ?? []) if (id > state.after && !state.hinted?.includes(id) && hints.size < RWA_HINT_MAX) hints.add(id);
          }
        }
        const ids = all.filter((id) => id > state.after && !hints.has(id) && !state.hinted?.includes(id));
        const batch = ids.slice(0, cap);
        const order = [...hints, ...batch];
        let stopped = false;
        for (const id of order) {
          if (stale()) { stopped = true; break; }
          calls++;
          // A 4xx answer or a body without a `tokens` array skips the asset (its rows are kept); 5xx, timeout, network and budget stop the pass here.
          const body = await get(`/rwas/${encodeURIComponent(id)}`, RWA_ASSET_QUERY).then((data) => ({ data }), (e: unknown) => {
            if (e instanceof CgError && e.code === 'http' && e.status !== undefined && e.status >= 400 && e.status < 500 && e.status !== 429) return null;
            throw e;
          });
          const aa = body && rwaAttrsOf(body.data);
          if (!aa || !Array.isArray(aa.tokens)) { skipped++; keep.add(id); d.log.warn({ skippedAsset: id }, 'rwa asset skipped: no usable document'); }
          else for (const t of rwaTokensOf(aa)) rows.set(t.mint, { mint: t.mint, rwaId: id, issuerId: t.issuerId ?? 'unknown', symbol: t.symbol });
          assets++;
          if (hints.has(id)) readHints.push(id); else last = id;
        }
        done = !stopped && batch.length === ids.length && readHints.length === hints.size;
      } catch (e) {
        failed = true;
        if ((e as { code?: string })?.code === 'budget') refused++;
        d.log.warn({ errName: errName(e), code: (e as { code?: string })?.code }, 'rwa allow-list pass stopped, nothing is deleted');
      }
      const at = now();
      deleted = await d.db.transaction(async (tx) => {
        if (rows.size) await tx.insert(rwaMints).values([...rows.values()].map((r) => ({ ...r, updatedAt: at })))
          .onConflictDoUpdate({ target: rwaMints.mint, set: { rwaId: sql`excluded.rwa_id`, issuerId: sql`excluded.issuer_id`, symbol: sql`excluded.symbol`, updatedAt: sql`excluded.updated_at` } });
        if (keep.size) await tx.update(rwaMints).set({ updatedAt: at }).where(inArray(rwaMints.rwaId, [...keep])); // a skipped asset's rows stay out of the delete
        if (failed || !done || stale()) return 0;
        const cycle = new Date(state.cycleStart);
        const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(rwaMints).where(gte(rwaMints.updatedAt, cycle));
        if (!n) return 0; // a cycle that found no mint never wipes the table
        return (await tx.delete(rwaMints).where(lt(rwaMints.updatedAt, cycle)).returning({ m: rwaMints.mint })).length;
      });
      upserted = rows.size;
      const next: State = done && !failed ? { after: '', cycleStart: new Date(at.getTime() + 1).toISOString(), full: true } : // +1 ms: rows of this last pass belong to the cycle that just ended
       { after: last, cycleStart: state.cycleStart, full: state.full === true, hinted: [...(state.hinted ?? []), ...readHints] };
      delay = !state.full && !(done && !failed) ? RWA_CATCHUP_INTERVAL_MS : RWA_REFRESH_MS;
      if (!failed || last !== state.after || readHints.length) await d.redis.set(RWA_STATE_KEY, JSON.stringify(next));
    } finally {
      running = false;
      d.log.info({ assets, upserted, deleted, skipped, calls, refused }, 'rwa allow-list pass');
      if (firstCycle && delay !== RWA_REFRESH_MS) d.log.warn({ assets, refused }, 'rwa allow-list: first cycle incomplete, a tokenized stock not yet listed reads as an ordinary token (R01/R02, DANGER) until it is');
    }
    return delay ?? RWA_REFRESH_MS;
  }
  const timer = d.timer ?? { set: (fn: () => void, ms: number) => setTimeout(fn, ms), clear: (h: unknown) => clearTimeout(h as NodeJS.Timeout) };
  let handle: unknown, active = false;
  const tick = async (): Promise<void> => {
    const g = gen;
    let delay = RWA_CATCHUP_INTERVAL_MS; // a pass that throws before the cursor was loaded, or in the first cycle, retries soon
    try { delay = await run(); } catch (e) { if (loadedFull) delay = RWA_REFRESH_MS; /* it may have read 300 assets: no 10-minute loop while the database is down */ d.log.warn({ errName: errName(e) }, 'rwa allow-list pass failed'); }
    if (active && g === gen) handle = timer.set(() => void tick(), delay);
  };
  /**
   * Called when this process becomes leader. Empty table or an unfinished first cycle (cursor without `full`): a pass now, then the
   * catch-up cadence. Otherwise the first pass comes in a day. Each pass schedules the next one itself; a failure here schedules a retry.
   */
  const begin = async (): Promise<void> => {
    stop(); active = true;
    const g = gen;
    try {
      const st = await load();
      const empty = !(await d.db.select({ m: rwaMints.mint }).from(rwaMints).limit(1)).length;
      if (g !== gen) return;
      if (empty || (st && !st.full)) await tick(); else handle = timer.set(() => void tick(), RWA_REFRESH_MS);
    } catch (e) {
      d.log.warn({ errName: errName(e) }, 'rwa allow-list start failed');
      if (active && g === gen) handle = timer.set(() => void tick(), RWA_CATCHUP_INTERVAL_MS);
    }
  };
  const stop = (): void => { active = false; gen++; if (handle !== undefined) timer.clear(handle); handle = undefined; };
  return { run, begin, stop };
}
