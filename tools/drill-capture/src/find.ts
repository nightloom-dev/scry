// find: candidates for drill packs (SPEC 8.3). One megafilter call per list (trending, recent) for PumpSwap and DAMM v2, then two calls per
// pool (liquidity_events kind=remove, ohlcv/second aggregate 30). Bounded by maxPools; the run prints how many calls it made.
import { parseLiquidityEvents, parseOhlcv, type CgLiquidity } from '../../../apps/server/src/detector/cgshapes.js';
import { parsePools } from '../../../apps/server/src/cg/parse.js';
import { DEFAULT_DEX_IDS } from '../../../apps/server/src/xray/rules.config.js';
import { SOL, type Api } from './api.js';

export const MIN_SHARE = 0.3; // SPEC 8.3: removal of at least 30% of the reserve
export const MIN_DROP = 0.8; // SPEC 8.3: price fall of at least 80% ...
export const DROP_WINDOW_MS = 10 * 60_000; // ... within 10 minutes
export const SERIES_GAP_MS = 5 * 60_000; // removals closer than this belong to one series
const BEFORE_MS = 20 * 60_000, AFTER_MS = 10 * 60_000; // suggested capture window around the event
const RECENT_HOURS = 24;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export type Candidate = {
  pool: string; mint: string; symbol: string; dex: string | null; at: number; share: number | null; removals: number; spanMs: number; drop: number | null; capture: string;
};
export type FindOpts = { maxPools: number; since: number; dexes: string[]; now: number; out?: string };
export type FindResult = { candidates: Candidate[]; examined: number; failed: number; calls: number };

const ALIAS: Record<string, string> = { 'damm-v2': DEFAULT_DEX_IDS.damm_v2, damm_v2: DEFAULT_DEX_IDS.damm_v2, damm: DEFAULT_DEX_IDS.damm_v2 };
export const dexIds = (list: string[]) => list.map((d) => ALIAS[d] ?? d);

/** Biggest series of removals (gaps under SERIES_GAP_MS): its share of the reserve before it, count and span. Reserve before = reserve now + every removal from the series start on (adds are not read). */
export function removalSeries(removals: CgLiquidity[], reserveNow: number | null): { share: number | null; count: number; at: number; spanMs: number } | undefined {
  const r = removals.filter((e) => e.kind === 'remove' && e.usd >= 0).sort((a, b) => a.at - b.at);
  let best: { share: number | null; count: number; at: number; spanMs: number; usd: number } | undefined;
  for (let i = 0; i < r.length;) {
    let j = i + 1;
    while (j < r.length && r[j]!.at - r[j - 1]!.at <= SERIES_GAP_MS) j++;
    const usd = r.slice(i, j).reduce((a, e) => a + e.usd, 0);
    const after = r.slice(i).reduce((a, e) => a + e.usd, 0);
    const share = reserveNow === null || !(after > 0) ? null : usd / (reserveNow + after);
    const cand = { share, count: j - i, at: r[i]!.at, spanMs: r[j - 1]!.at - r[i]!.at, usd };
    if (!best || (share ?? -1) > (best.share ?? -1) || (share === null && best.share === null && usd > best.usd)) best = cand;
    i = j;
  }
  return best && { share: best.share, count: best.count, at: best.at, spanMs: best.spanMs };
}

/** Largest fall of the close within DROP_WINDOW_MS after any candle, with the time of its start. */
export function worstDrop(candles: { at: number; close: number }[]): { drop: number; at: number } | undefined {
  let best: { drop: number; at: number } | undefined;
  for (let i = 0; i < candles.length; i++) {
    const a = candles[i]!;
    if (!(a.close > 0)) continue;
    for (let j = i + 1; j < candles.length && candles[j]!.at - a.at <= DROP_WINDOW_MS; j++) {
      const d = 1 - candles[j]!.close / a.close;
      if (!best || d > best.drop) best = { drop: d, at: a.at };
    }
  }
  return best;
}

const slugOf = (symbol: string, at: number) => `${symbol.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'pool'}-${new Date(at).toISOString().slice(0, 10).replace(/-/g, '')}`;

export async function find(api: Api, o: FindOpts): Promise<FindResult> {
  const common = { networks: 'solana', dexes: dexIds(o.dexes).join(','), sort: 'h1_trending', include: 'base_token,quote_token,dex' };
  const lists = [await api.json('/onchain/pools/megafilter', common), await api.json('/onchain/pools/megafilter', { ...common, pool_created_hour_max: RECENT_HOURS })];
  const seen = new Set<string>();
  const pools = lists.flatMap((d) => parsePools(d, (a) => BASE58.test(a))).filter((p) => p.pool && !seen.has(p.pool) && seen.add(p.pool)).slice(0, o.maxPools);
  const out: Candidate[] = [];
  let failed = 0;
  for (const p of pools) {
    let removals: CgLiquidity[], candles: ReturnType<typeof parseOhlcv>;
    try {
      removals = parseLiquidityEvents(await api.json(`${SOL}/pools/${p.pool}/liquidity_events`, { kind: 'remove', per_page: 50 })).filter((e) => e.at >= o.since);
      candles = parseOhlcv(await api.json(`${SOL}/pools/${p.pool}/ohlcv/second`, { aggregate: 30, limit: 1000, currency: 'usd', token: p.address })).filter((c) => c.at >= o.since);
    } catch { failed++; continue; } // a 400 (DEX not tracked) or a timeout of one pool must not stop the run
    const s = removalSeries(removals, p.reserveUsd);
    const d = worstDrop(candles);
    const bigRemoval = s?.share != null && s.share >= MIN_SHARE, bigDrop = d !== undefined && d.drop >= MIN_DROP;
    if (!bigRemoval && !bigDrop) continue;
    const at = bigRemoval ? s!.at : d!.at;
    const last = bigRemoval ? s!.at + s!.spanMs : d!.at + DROP_WINDOW_MS;
    const iso = (t: number) => new Date(t).toISOString();
    const symbol = p.symbol ?? '?';
    out.push({
      pool: p.pool!, mint: p.address, symbol, dex: p.dex, at, share: s?.share ?? null, removals: s?.count ?? 0, spanMs: s?.spanMs ?? 0, drop: d?.drop ?? null,
      capture: `capture --pool ${p.pool} --from ${iso(at - BEFORE_MS)} --to ${iso(last + AFTER_MS)} --slug ${slugOf(symbol, at)} --out ${o.out ?? '<dir outside the repository>'}`,
    });
  }
  out.sort((a, b) => (b.share ?? 0) - (a.share ?? 0) || (b.drop ?? 0) - (a.drop ?? 0));
  return { candidates: out, examined: pools.length, failed, calls: api.calls() };
}

const pct = (x: number | null) => (x === null ? 'n/a' : `${(x * 100).toFixed(1)}%`);
export function formatCandidate(c: Candidate): string {
  const span = c.removals > 1 ? `${Math.round(c.spanMs / 1000)}s` : '-';
  return `${c.pool} ${c.mint} ${c.symbol} ${new Date(c.at).toISOString()} removed=${pct(c.share)} removals=${c.removals} span=${span} drop10m=${pct(c.drop)}\n  ${c.capture}`;
}
