// The five Discover feeds. Each returns items plus the CoinGecko fetch times and whether every sub-source answered.
import { isBase58Pubkey, type DiscoverResponse } from '@scry/shared';
import type { CgClient } from '../cg/client.js';
import { arr, obj, parsePools as parsePoolDoc, parseMulti, type PoolRow } from '../cg/parse.js';
import { CG_TTL } from '../cg/ttl.js';
import { DEFAULT_DEX_IDS, FAST_PATH_BUDGET_MS, type DexIds } from '../xray/rules.config.js';
import type { Slot } from '../xray/sink.js';
import type { CrowdVotes } from '../xray/crowd.js';
import { within } from '../api/errors.js';
import { buildXray, fetchFastSources, num, str } from '../xray/token.js';
import { writeLpFlag } from '../xray/lpflag.js';
import * as C from './discover.config.js';
import { StoreError, type DiscoverStore } from './store.js';

export type Item = DiscoverResponse['items'][number];
export interface Ctx { cg: CgClient; store: DiscoverStore; dexIds: DexIds; now: () => number }
export interface Feed { items: Item[]; fetched: string[]; complete: boolean }

const P = C.DISCOVER_PRIORITY;
const SOL = '/onchain/networks/solana';
/** Upstream addresses go into URL paths and the response: only real 32-byte public keys pass. */
const parsePools = (doc: unknown, side: 'base' | 'quote' = 'base'): PoolRow[] => parsePoolDoc(doc, isBase58Pubkey, side);
/** Without `include` the live megafilter answer has no `included` block: no names, logos or DEX data. */
const INCLUDE = 'base_token,quote_token,dex';
const item = (r: { address: string; symbol: string | null; name: string | null; logoUrl: string | null; priceUsd: number | null; change24hPct: number | null }, extra: Partial<Item> = {}): Item => ({
  mint: r.address, symbol: r.symbol ?? '', name: r.name ?? r.symbol ?? '', logoUrl: r.logoUrl, priceUsd: r.priceUsd, change24hPct: r.change24hPct, level: null, note: null, ...extra,
});
const dexList = (ids: DexIds) => { const m = { ...DEFAULT_DEX_IDS, ...ids }; return [m.pumpswap, m.damm_v2]; };

/** Fresh graduates: 1 call (megafilter). */
export async function fresh(c: Ctx): Promise<Feed> {
  const r = await c.cg.get('/onchain/pools/megafilter', {
    networks: 'solana', dexes: dexList(c.dexIds).join(','), pool_created_hour_max: C.FRESH_MAX_AGE_HOURS, sort: C.TRENDING_SORT, checks: 'good_gt_score', include: INCLUDE,
  }, { ttlSec: CG_TTL.megafilter, priority: P });
  return { items: dedupe(parsePools(r.data)).slice(0, C.DISCOVER_LIMIT).map((p) => item(p)), fetched: [r.fetchedAt], complete: true };
}

/** A token shows once in a feed of tokens, even if several of its pools match. */
const dedupe = <T>(rows: T[], key: (r: T) => string = (r) => (r as unknown as PoolRow).address) => rows.filter((p, i) => rows.findIndex((q) => key(q) === key(p)) === i);

/**
 * Clean gainers: 1 megafilter call, then the real fast verdict (info + market, 2 calls) for each of the top GAINERS_CANDIDATES.
 * Pools gaining more than GAINERS_MAX_CHANGE_24H_PCT are dropped first, so real tokens fill the candidate slots.
 * R19 (Crowd Radar) is in the verdict: one batched database read for all candidates; a failed read makes the verdicts partial, so the feed is incomplete.
 * Only a CLEAN, non-partial verdict counts. A candidate whose sources fail, are late or are malformed is left out and the feed is incomplete (not cached).
 */
export async function cleanGainers(c: Ctx): Promise<Feed> {
  const r = await c.cg.get('/onchain/pools/megafilter', {
    networks: 'solana', sort: 'h24_price_change_percentage_desc', reserve_in_usd_min: C.GAINERS_MIN_RESERVE_USD,
    h24_volume_usd_min: C.GAINERS_MIN_VOLUME_24H_USD, checks: 'good_gt_score', include: INCLUDE,
  }, { ttlSec: CG_TTL.megafilter, priority: P });
  const cands = dedupe(parsePools(r.data).filter((p) => p.change24hPct === null || p.change24hPct <= C.GAINERS_MAX_CHANGE_24H_PCT)).slice(0, C.GAINERS_CANDIDATES);
  const fetched = [r.fetchedAt];
  let complete = true;
  const at = new Date(c.now()).toISOString();
  // started with the candidates' fetches and joined at the end: a slow database does not delay them
  const crowdP = c.store.radarVotes
    ? within(Promise.resolve().then(() => c.store.radarVotes!(cands.map((p) => p.address))), FAST_PATH_BUDGET_MS).then((m) => m, () => 'failed' as const)
    : Promise.resolve(undefined); // no database wired: R19 is not asked for
  const slotOf = (crowd: Awaited<typeof crowdP>, mint: string): Slot<CrowdVotes> => (crowd === undefined ? undefined : crowd === 'failed' || !crowd.has(mint) ? 'failed' : { v: { votes: crowd.get(mint)! }, at });
  const clean = await Promise.all(cands.map(async (p): Promise<boolean> => {
    try {
      const [info, market] = await fetchFastSources(c.cg, p.address, FAST_PATH_BUDGET_MS, P);
      if (info.status === 'rejected' || market.status === 'rejected') throw new Error('source failed');
      // An info document without an attributes object is not "no risk": it is no data. The X-Ray module rejects this shape itself.
      const attrs = obj(obj(info.value.data).data).attributes;
      if (typeof attrs !== 'object' || attrs === null || Array.isArray(attrs)) throw new Error('info without attributes');
      const v = buildXray(p.address, info.value, market.value, c.dexIds, { crowd: slotOf(await crowdP, p.address) }).verdict;
      if (v.partial) throw new Error('partial verdict');
      fetched.push(info.value.fetchedAt, market.value.fetchedAt);
      return v.level === 'CLEAN';
    } catch {
      complete = false;
      return false;
    }
  }));
  return { items: cands.filter((_, i) => clean[i]).map((p) => item(p, { level: 'CLEAN' })).slice(0, C.DISCOVER_LIMIT), fetched, complete };
}

// Limit: the spec also lists the detector's own incidents as a source of this feed; they do not join it, only CoinGecko liquidity_events do.
/** LP dumps: 1 megafilter call (PumpSwap and DAMM v2, trending order, top LP_POOLS pools, one per pool) + 1 liquidity_events call per pool. */
export async function lpDumps(c: Ctx): Promise<Feed> {
  const r = await c.cg.get('/onchain/pools/megafilter', {
    networks: 'solana', dexes: dexList(c.dexIds).join(','), sort: C.TRENDING_SORT, include: INCLUDE,
  }, { ttlSec: CG_TTL.megafilter, priority: P });
  const pools = parsePools(r.data).filter((p) => p.pool).slice(0, C.LP_POOLS);
  const now = c.now();
  const since = now - C.LP_WINDOW_SEC * 1000;
  const fetched = [r.fetchedAt];
  const events = await Promise.allSettled(pools.map((p) =>
    c.cg.get(`${SOL}/pools/${p.pool}/liquidity_events`, { kind: 'remove', per_page: C.LP_EVENTS_PER_PAGE }, { ttlSec: CG_TTL.discoverLiquidity, priority: P })));
  const found: Array<{ p: PoolRow; pct: number; usd: number; lastMs: number; fetchedAt: string }> = [];
  pools.forEach((p, i) => {
    const e = events[i]!;
    if (e.status !== 'fulfilled') return;
    fetched.push(e.value.fetchedAt);
    if (p.reserveUsd === null || !(p.reserveUsd > 0)) return; // unknown or empty reserve: no honest percentage
    let removed = 0, lastMs = 0;
    for (const ev of arr(obj(e.value.data).data)) {
      const a = obj(obj(ev).attributes);
      const t = Date.parse(str(a.block_timestamp) ?? '');
      const usd = num(a.volume_in_usd);
      if ((a.kind === undefined || a.kind === 'remove') && t >= since && t <= now && usd !== null && usd >= 0) { removed += usd; lastMs = Math.max(lastMs, t); }
    }
    const pct = Math.round((removed / (p.reserveUsd + removed)) * 100);
    if (removed > 0 && pct >= C.LP_MIN_PCT) found.push({ p, pct, usd: removed, lastMs, fetchedAt: [r.fetchedAt, e.value.fetchedAt].sort()[0]! }); // the older of the two documents the card is built from
  });
  found.sort((a, b) => b.pct - a.pct);
  const perMint = dedupe(found, (f) => f.p.address); // sorted: the first is the worst pool; the list keys rows by mint
  const shown = perMint.slice(0, C.DISCOVER_LIMIT).map((f) => ({ ...f, level: f.pct >= C.LP_DANGER_PCT ? 'DANGER' as const : 'CAUTION' as const }));
  // the feed owns the fact: every card it shows is also kept per mint for LP_WINDOW_SEC, for the fast verdicts (a later build that no longer shows the mint leaves it to expire)
  // `at` is when the documents were fetched, not when the feed was built: the verdict's dataAsOf must not look fresher than the events
  await Promise.allSettled(shown.map(({ p, pct, usd, lastMs, level, fetchedAt }) => writeLpFlag(c.cg, p.address, { pct, level, at: fetchedAt, usd, lastMs })));
  return {
    items: shown.map(({ p, pct, level }) =>
      item(p, { level, note: { key: 'discover.lp_removed', params: { pct } } })),
    fetched, complete: events.every((e) => e.status === 'fulfilled'),
  };
}

/** Tokenized stocks: 1 megafilter call with the rwa_stock quote preset, by 24 h volume. The preset filters the QUOTE token, so the stock is the quote side of each pool (live answer). */
export const STOCKS_REQUEST = { path: '/onchain/pools/megafilter', query: { networks: 'solana', quote_token_preset: 'rwa_stock', sort: C.STOCKS_SORT, include: INCLUDE }, ttlSec: CG_TTL.megafilter, priority: P } as const;
/** Stock mints and symbols of a `stocks` feed document (the RWA allow-list job reads assets for these first; a hint for ordering, never a listing). */
export const stockHints = (doc: unknown): Array<{ mint: string; symbol: string }> => parsePools(doc, 'quote').flatMap((p) => (p.symbol ? [{ mint: p.address, symbol: p.symbol }] : []));
export async function stocks(c: Ctx): Promise<Feed> {
  const r = await c.cg.get(STOCKS_REQUEST.path, STOCKS_REQUEST.query, { ttlSec: STOCKS_REQUEST.ttlSec, priority: STOCKS_REQUEST.priority });
  // a stock listed in several pools: the pool with the largest reserve (liquidity) represents it, not the busiest one
  // the feed keeps the API order (24 h volume): each stock sits where it first appears, with its largest-reserve pool
  const rows = parsePools(r.data, 'quote');
  const best = new Map<string, PoolRow>();
  for (const p of rows) if ((p.reserveUsd ?? -1) > (best.get(p.address)?.reserveUsd ?? -2)) best.set(p.address, p);
  return { items: dedupe(rows).map((p) => best.get(p.address)!).slice(0, C.DISCOVER_LIMIT).map((p) => item(p)), fetched: [r.fetchedAt], complete: true };
}

/** `token_price` `{data:{attributes:{h24_price_change_percentage:{mint:pct}}}}` as a map mint -> pct. */
function parseChanges(doc: unknown): Map<string, number> {
  const out = new Map<string, number>();
  for (const [k, v] of Object.entries(obj(obj(obj(obj(doc).data).attributes).h24_price_change_percentage))) {
    const n = num(v);
    if (n !== null) out.set(k, n);
  }
  return out;
}

/** Names, logos, prices and 24h change for up to ENRICH_MAX_MINTS mints, in input order: 2 calls (tokens/multi, token_price). */
async function enrich(c: Ctx, mints: string[]): Promise<Feed> {
  mints = mints.filter(isBase58Pubkey).slice(0, C.ENRICH_MAX_MINTS); // addresses go into a URL path: only real public keys
  const list = mints.join(',');
  if (!list) return { items: [], fetched: [], complete: true };
  const [multi, price] = await Promise.allSettled([
    c.cg.get(`${SOL}/tokens/multi/${list}`, {}, { ttlSec: CG_TTL.tokensMulti, priority: P }),
    c.cg.get('/onchain/simple/networks/solana/token_price/' + list, { include_24hr_price_change: true }, { ttlSec: CG_TTL.tokenPrice, priority: P }),
  ]);
  if (multi.status === 'rejected') throw multi.reason;
  const changes = price.status === 'fulfilled' ? parseChanges(price.value.data) : new Map<string, number>();
  const byMint = new Map(parseMulti(multi.value.data, isBase58Pubkey).map((t) => [t.address, t]));
  const items = mints.flatMap((m) => { const t = byMint.get(m); return t ? [item({ ...t, change24hPct: changes.get(m) ?? null })] : []; });
  return { items, fetched: [multi.value.fetchedAt, ...(price.status === 'fulfilled' ? [price.value.fetchedAt] : [])], complete: price.status === 'fulfilled' };
}

/**
 * Seeker radar: most checked and voted mints (database only; counts, never wallets), then 2 calls.
 * The window starts at the hour bucket before the current one (xray_views is bucketed by hour): it covers between one and two hours.
 */
export async function radar(c: Ctx): Promise<Feed> {
  const since = new Date(Math.floor((c.now() - C.RADAR_WINDOW_SEC * 1000) / 3_600_000) * 3_600_000);
  let rows;
  try { rows = await c.store.radar(since, C.DISCOVER_LIMIT); } catch (e) { throw new StoreError(e); }
  return enrich(c, rows.filter((r) => r.checks + r.votes >= C.RADAR_MIN_ACTIVITY).map((r) => r.mint));
}
