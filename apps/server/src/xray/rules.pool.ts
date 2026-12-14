// Pool and flow rules: R06 creator sells, R07 liquidity removal, R08-R10 pool quality, R14 sell pressure (SPEC 5.5.3).
import { PENALTY, RULE } from './rules.config.js';
import { EP } from './endpoints.js';
import { r1 } from './parse.js';
import { ref, type Sink, type SrcRef } from './sink.js';
import type { Deep } from './types.js';

export type PoolCtx = {
  deep: Deep; dex: 'pumpswap' | 'damm_v2' | 'other';
  /** Top pool of the market document (fallback for reserve and age when the pool call failed). */
  market?: { reserveUsd: number | null; createdAtMs: number | null; at: string };
  dev: string | null; devHoldPct: number | null; fdvUsd: number | null; infoAt: string; marketAt?: string;
  /** The token is the quote side of this pool (`isQuoteSide`): the 5-minute buyers and sellers are the base token's, so R14 is not evaluated. */
  quoteSide?: boolean;
};
const sec = (ms: number) => Math.max(0, Math.round(ms / 1000));

export function poolRules(s: Sink, c: PoolCtx): void {
  const now = c.deep.nowMs;
  const pool = s.take(c.deep.pool, 'R10'); // serves R08, R09, R10 and R14; all but R09 can score
  const reserve = pool?.v.reserveUsd ?? c.market?.reserveUsd ?? null;
  const createdAt = pool?.v.createdAtMs ?? c.market?.createdAtMs ?? null;
  const poolSrc: SrcRef[] = pool ? ref(EP.pool, pool.at) : c.market ? ref(EP.market, c.market.at) : [];

  if (c.dex === 'damm_v2') {
    if (pool && pool.v.lockedPct === null) s.skip('rule', 'R08'); // pool arrived without the lock figure
    else if (pool && pool.v.lockedPct! < RULE.R08.lockedBelowPct) {
      s.add({ rule: 'R08', severity: 'warn', group: 'liquidity', key: 'fact.liquidity_unlocked', params: { pct: r1(pool.v.lockedPct!) }, pts: RULE.R08.pts, sources: poolSrc });
    }
  }
  if (!poolSrc.length) { /* no pool data at all: already marked by the failed slot or the missing top pool */ } else {
    if (createdAt === null) s.skip('rule', 'R09');
    else {
      const age = sec(now - createdAt);
      if (age < RULE.R09.young24hSec) {
        s.add({ rule: 'R09', severity: 'warn', group: 'liquidity', key: 'fact.pool_young', params: { age }, pts: age < RULE.R09.young1hSec ? RULE.R09.pts1h : RULE.R09.pts24h, sources: poolSrc });
      }
    }
    if (reserve === null) s.skip('rule', 'R10');
    else if (reserve < RULE.R10.mid) {
      s.add({ rule: 'R10', severity: 'warn', group: 'liquidity', key: 'fact.low_liquidity', params: { usd: Math.round(reserve) }, pts: reserve < RULE.R10.low ? RULE.R10.lowPts : RULE.R10.midPts, sources: poolSrc });
    }
  }
  // R14 fires only with sellers >= 2.5x buyers AND a net outflow: skip only when what is missing could still make it fire
  const { buyers5: b, sellers5: sl, net5Usd: net } = pool?.v ?? { buyers5: null, sellers5: null, net5Usd: null };
  const tiny = b !== null && sl !== null && b + sl < RULE.R14.minTraders; // decided: too few traders to call it pressure
  if (pool && sl !== 0 && !tiny && !c.quoteSide) {
    const unknownCounts = b === null || sl === null;
    if (net !== null && net >= 0) { /* no net outflow: decided */ }
    else if (unknownCounts || net === null) {
      if (unknownCounts || sl! >= RULE.R14.sellersToBuyers * b!) s.skip('rule', 'R14');
    } else if (sl! >= RULE.R14.sellersToBuyers * b!) {
      s.add({ rule: 'R14', severity: 'warn', group: 'flow', key: 'fact.sell_pressure', params: { sellers: sl!, buyers: b! }, pts: RULE.R14.pts, sources: ref(EP.pool, pool.at) });
    }
  }

  const evs = s.take(c.deep.liq, 'R07');
  if (evs) {
    const cut = now - RULE.R07.windowSec * 1000;
    const removes = evs.v.filter((e) => e.remove !== false);
    if (removes.some((e) => e.remove === null || e.usd === null || e.at === null)) s.skip('rule', 'R07'); // a removal we cannot size or date
    const rem = removes.filter((e) => e.at !== null && e.at >= cut && e.usd !== null);
    if (rem.length) {
      const removed = rem.reduce((a, e) => a + e.usd!, 0);
      if (reserve === null) s.skip('rule', 'R07');
      else {
        const pct = (removed / (reserve + removed)) * 100;
        const last = rem.reduce((a, e) => (e.at! > a.at! ? e : a));
        if (pct >= RULE.R07.warnPct) {
          const crit = pct >= RULE.R07.criticalPct;
          const who = last.from;
          s.add({
            rule: 'R07', severity: crit ? 'critical' : 'warn', group: 'liquidity', key: 'fact.lp_removed',
            params: { usd: Math.round(removed), pct: Math.round(pct), ago: sec(now - last.at!) }, pts: crit ? PENALTY.critical : RULE.R07.warnPts, at: last.at,
            sources: ref(EP.liq, evs.at), ...(who ? { actors: [{ address: who, role: who === c.dev ? 'creator' as const : 'lp' as const }] } : {}),
          });
        }
      }
    }
  }
}

/** R06: the creator's sales in the token's own trades (`tokens/{mint}/trades`), not the pool's, so it runs on either side of the top pool. */
export function creatorSellRule(s: Sink, c: Pick<PoolCtx, 'deep' | 'dev' | 'devHoldPct' | 'fdvUsd' | 'infoAt'>): void {
  const now = c.deep.nowMs;
  const tr = s.take(c.deep.trades, 'R06');
  if (tr && c.dev) {
    const cut = now - RULE.R06.windowSec * 1000;
    const all = tr.v.filter((t) => t.kind !== 'buy' && t.from === c.dev);
    if (all.some((t) => t.kind === null || t.at === null || t.usd === null)) s.skip('rule', 'R06'); // a creator sale we cannot date or size
    const sells = all.filter((t) => t.kind === 'sell' && t.at !== null && t.usd !== null && t.at >= cut);
    if (sells.length) {
      const sold = sells.reduce((a, t) => a + t.usd!, 0);
      if (c.devHoldPct === null || c.fdvUsd === null) s.skip('rule', 'R06');
      else {
        const share = (sold / (sold + (c.devHoldPct / 100) * c.fdvUsd)) * 100;
        if (share > RULE.R06.sharePct) {
          const at = Math.max(...sells.map((t) => t.at!));
          s.add({
            rule: 'R06', severity: 'critical', group: 'creator', key: 'fact.creator_sold', params: { pct: Math.round(share), usd: Math.round(sold), ago: sec(now - at) },
            pts: PENALTY.critical, at, sources: ref(EP.trades, tr.at).concat(ref(EP.info, c.infoAt)), actors: [{ address: c.dev, role: 'creator' }],
          });
        }
      }
    }
  }
}
