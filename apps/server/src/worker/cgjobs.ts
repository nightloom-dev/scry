// CoinGecko-backed detector inputs: P0 attribution on an anomaly, the insider-set job (P3), the batch price poll for call_only/pin (P2).
// Mainnet only: CoinGecko does not index devnet (SPEC 8.2), where attribution comes from the transaction (pool-feed).
import type { Cluster } from '@scry/shared';
import { WSOL_MINT } from '@scry/shared';
import { inArray, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { within } from '../api/errors.js';
import type { CgClient } from '../cg/client.js';
import { CG_TTL } from '../cg/ttl.js';
import { insiderSets } from '../db/schema.js';
import * as shapes from '../detector/cgshapes.js';
import { CG_ATTRIBUTION_MS, MAJOR_MINTS, POLL_BATCH, STABLE_MINTS } from '../detector/detector.config.js';
import { objectKey, type Detector } from '../detector/detector.js';
import { REFUSED_LOG_MS, SOL_PRICE_MS } from './feed.config.js';
import { Seen } from './seen.js';

const NET = '/onchain/networks/solana';
const get = (cg: CgClient, path: string, query: Record<string, string | number | boolean>, ttlSec: number, priority: 0 | 2 | 3) =>
  within(cg.get(path, query, { ttlSec, priority }), CG_ATTRIBUTION_MS).then((r) => r.data);

/** Pools whose DEX CoinGecko answered 400 "not tracked" on liquidity_events (pump-fun, DLMM, DBC, LaunchLab): never asked again in this process. */
// ponytail: per pool, not per DEX id (the pool does not carry its DEX here); unbounded but one short string per pool seen.
const noLiquidity = new Set<string>();
const liquidity = (cg: CgClient, pool: string, query: Record<string, string | number>, prio: 0 | 3): Promise<unknown> =>
  noLiquidity.has(pool) ? Promise.resolve(undefined)
    : get(cg, `${NET}/pools/${pool}/liquidity_events`, query, CG_TTL.liquidityEvents, prio).catch((e) => {
      if ((e as { status?: number })?.status === 400) { noLiquidity.add(pool); return undefined; }
      throw e;
    });

/** P0: who removed the LP and who sold (SPEC 7.2 point 2), into the engine as liquidity and trade events. A signature already ingested from the chain feed is skipped. */
export function createAttribution(cg: CgClient, detector: Detector, seen: Seen = new Seen(), now: () => number = Date.now, log?: { debug(o: unknown, m?: string): void }) {
  return async (a: { cluster: Cluster; pool: string; object: string }): Promise<void> => {
    if (a.cluster !== 'mainnet') return;
    const [liq, trades] = await Promise.allSettled([
      liquidity(cg, a.pool, { kind: 'remove', per_page: 20 }, 0),
      get(cg, `${NET}/pools/${a.pool}/trades`, {}, CG_TTL.tokenTrades, 0),
    ]);
    const rx = now();
    // `Seen` is only the cheap first filter (and is marked after a successful ingest); the engine holds signatures for the whole window.
    if (liq.status === 'fulfilled') for (const e of shapes.parseLiquidityEvents(liq.value)) {
      const k = e.sig ?? `l${e.at}${e.provider}`;
      if (!seen.has(k)) { await detector.ingest({ type: 'liquidity', object: a.object, at: e.at, kind: e.kind, provider: e.provider }, rx); seen.add(k); }
    }
    if (trades.status === 'fulfilled') {
      const all = shapes.parseTrades(trades.value);
      // Without the transaction hash a trade can never match the on-chain copy, so it is skipped (one line per batch).
      const unsigned = all.filter((t) => !t.sig).length;
      if (unsigned) log?.debug({ unsigned }, 'coingecko trades without tx_hash skipped');
      for (const t of all) {
        const k = t.sig;
        if (k && !seen.has(k)) { await detector.ingest({ type: 'trade', sig: k, object: a.object, at: t.at, side: t.side, wallet: t.wallet, amount: t.amount, usd: t.usd }, rx); seen.add(k); }
      }
    }
  };
}

/** Guard tokens (mode `auto`, mainnet) that get an insider set: never stablecoins and majors, never pins or call-only watches. */
export function insiderTargets(detector: Detector): { mint: string; pool: string | null }[] {
  const out: { mint: string; pool: string | null }[] = [];
  for (const o of detector.objects()) {
    if (!o.startsWith('mainnet:')) continue;
    const g = detector.watchesOf(o).find((w) => w.mode === 'auto');
    if (g && !STABLE_MINTS.includes(g.mint) && !MAJOR_MINTS.includes(g.mint)) out.push({ mint: g.mint, pool: g.pool });
  }
  return out;
}

const HOLDERS_Q = { holders: 20, include_pnl_details: true } as const;
const TRADERS_Q = { traders: 50 } as const;

/** SPEC 7.2 point 3: recompute and store the insider set of one token; the engine gets it at once. */
export async function refreshInsiderSet(a: {
  cg: CgClient; db: PostgresJsDatabase; detector: Detector; mint: string; pool: string | null; now?: () => Date;
  /** token -> last time a governor refusal was logged (one line per token per REFUSED_LOG_MS). */
  refused?: Map<string, number>; log?: { warn(o: unknown, m?: string): void };
}): Promise<void> {
  const base = `${NET}/tokens/${a.mint}`;
  const [info, holders, traders, adds] = await Promise.allSettled([
    get(a.cg, `${base}/info`, {}, CG_TTL.tokenInfo, 3),
    get(a.cg, `${base}/top_holders`, HOLDERS_Q, CG_TTL.topHolders, 3),
    get(a.cg, `${base}/top_traders`, TRADERS_Q, CG_TTL.topTraders, 3),
    a.pool ? liquidity(a.cg, a.pool, { kind: 'add', per_page: 50 }, 3) : Promise.reject(new Error('no pool')),
  ]);
  const ok = <T>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : undefined);
  if (!ok(holders) && !ok(info)) { // nothing fresh: keep the previous set
    const t = (a.now ?? (() => new Date()))().getTime();
    const budget = [info, holders].some((r) => r.status === 'rejected' && (r.reason as { code?: string })?.code === 'budget');
    if (budget && t - (a.refused?.get(a.mint) ?? -Infinity) >= REFUSED_LOG_MS) { a.refused?.set(a.mint, t); a.log?.warn({ mint: a.mint }, 'insider set refused by the credit governor, keeping the old set'); }
    return;
  }
  const set = shapes.buildInsiderSet({ info: shapes.parseTokenInfo(ok(info)), holders: shapes.parseHolders(ok(holders)), traders: shapes.parseTraders(ok(traders)), lpAdds: shapes.parseLiquidityEvents(ok(adds)) });
  const t = (a.now ?? (() => new Date()))().getTime();
  const meta = { creator: set.creator, creatorBalance: set.creatorBalance, topHolders: set.topHolders, supply: set.supply, snapshotAt: t };
  await a.db.insert(insiderSets).values({ mint: a.mint, addresses: set.insiders, meta, computedAt: (a.now ?? (() => new Date()))() })
    .onConflictDoUpdate({ target: insiderSets.mint, set: { addresses: set.insiders, meta, computedAt: sql`excluded.computed_at` } });
  a.detector.setInsiderData(objectKey('mainnet', a.mint), { insiders: set.insiders, ...meta });
}

/** On start: the stored sets with the creator, top holders and supply (`insider_sets.meta`), so S3 and S6 work before the first recompute. No CoinGecko call. */
export async function loadInsiderSets(db: PostgresJsDatabase, detector: Detector, mints: string[]): Promise<void> {
  if (!mints.length) return;
  for (const r of await db.select().from(insiderSets).where(inArray(insiderSets.mint, mints))) {
    const insiders = r.addresses as Record<string, string>;
    const m = (r.meta ?? {}) as Partial<Pick<shapes.InsiderSet, 'creator' | 'creatorBalance' | 'topHolders' | 'supply'>> & { snapshotAt?: number };
    detector.setInsiderData(objectKey('mainnet', r.mint), {
      insiders, creator: m.creator ?? Object.entries(insiders).find(([, role]) => role === 'dev')?.[0], creatorBalance: m.creatorBalance, topHolders: m.topHolders, supply: m.supply, snapshotAt: m.snapshotAt,
    });
  }
}

/**
 * Batch poll of `simple/token_price`, at most POLL_BATCH addresses per call including wSOL (SPEC 7.2 point 4).
 * The SOL price (quote USD of the on-chain feed) rides in a call with room, else it has its own call at most every SOL_PRICE_MS.
 * `needSol` = a Guard with a SOL quote exists. Returns the last known SOL price.
 */
export function createPricePoller(a: { cg: CgClient; detector: Detector; mints: () => string[]; needSol: () => boolean; now?: () => number }) {
  let sol: number | undefined, solAt = -Infinity;
  const now = a.now ?? Date.now;
  const call = async (batch: string[]): Promise<void> => {
    const doc = await get(a.cg, `/onchain/simple/networks/solana/token_price/${batch.join(',')}`, { include_total_reserve_in_usd: true, include_24hr_price_change: true }, CG_TTL.tokenPrice, 2).catch(() => undefined);
    const at = (doc as { data?: { attributes?: { token_prices?: Record<string, string>; total_reserve_in_usd?: Record<string, string> } } } | undefined)?.data?.attributes;
    if (!at?.token_prices) return;
    const rx = now(), watched = new Set(a.mints());
    for (const [mint, p] of Object.entries(at.token_prices)) {
      const usd = Number(p), reserve = Number(at.total_reserve_in_usd?.[mint]);
      if (mint === WSOL_MINT && Number.isFinite(usd)) { sol = usd; solAt = rx; }
      if (Number.isFinite(usd) && watched.has(mint)) await a.detector.ingest({ type: 'price', object: objectKey('mainnet', mint), at: rx, usd, reserveUsd: Number.isFinite(reserve) ? reserve : undefined }, rx);
    }
  };
  return async (): Promise<number | undefined> => {
    const mints = [...new Set(a.mints())];
    const wantSol = a.needSol() && now() - solAt >= SOL_PRICE_MS && !mints.includes(WSOL_MINT);
    const chunks: string[][] = [];
    for (let i = 0; i < mints.length; i += POLL_BATCH) chunks.push(mints.slice(i, i + POLL_BATCH));
    if (wantSol) { const last = chunks[chunks.length - 1]; if (last && last.length < POLL_BATCH) last.push(WSOL_MINT); else chunks.push([WSOL_MINT]); }
    for (const c of chunks) await call(c);
    return sol;
  };
}
