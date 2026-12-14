// Holder and trader rules: R04 concentration, R12 exiting top traders, R13 pump with falling holders, R16 serial launcher, R18 bundle (SPEC 5.5.3).
import { RULE } from './rules.config.js';
import { EP } from './endpoints.js';
import { r1 } from './parse.js';
import { ref, type Sink } from './sink.js';
import type { Deep } from './types.js';

export type SmartCtx = { deep: Deep; dev: string | null; totalSupply: number | null; poolCreatedMs: number | null; infoAt: string };

export function smartRules(s: Sink, c: SmartCtx): void {
  const { deep } = c;
  const holders = s.take(deep.holders, 'R04');
  if (holders) {
    // top-10 without pool addresses: holders whose label says "pool" are not people
    const people = holders.v.filter((h) => !(h.label && RULE.R04.poolLabelRe.test(h.label)));
    if (!holders.v.length) s.skip('rule', 'R04'); // no holders listed (a list of pools only means people hold 0%: decided)
    const real = people.filter((h) => h.pct !== null).sort((a, b) => b.pct! - a.pct!).slice(0, RULE.R04.topN);
    // a holder without a percentage makes the sum a lower bound: only above the top tier is the outcome certain
    if (people.some((h) => h.pct === null) && real.reduce((a, h) => a + h.pct!, 0) < RULE.R04.highPct) s.skip('rule', 'R04');
    if (real.length) {
      const pct = real.reduce((a, h) => a + h.pct!, 0);
      if (pct >= RULE.R04.midPct) {
        s.add({
          rule: 'R04', severity: 'warn', group: 'crowd', key: 'fact.top10_concentrated', params: { pct: r1(pct) }, pts: pct >= RULE.R04.highPct ? RULE.R04.highPts : RULE.R04.midPts,
          sources: ref(EP.holders, holders.at), actors: real.slice(0, 3).map((h) => ({ address: h.address, role: 'top_holder' as const, ...(h.label ? { label: h.label } : {}) })),
        });
      }
    }
  }

  const traders = s.take(deep.traders, 'R12');
  if (traders) {
    const top = traders.v.slice(0, RULE.R12.traders);
    const sold = top.filter((t) => t.buy !== null && t.buy > 0 && t.sell !== null && t.sell / t.buy >= RULE.R12.soldRatio);
    const unknown = top.filter((t) => t.buy === null || t.sell === null).length;
    if (sold.length < RULE.R12.minSold && sold.length + unknown >= RULE.R12.minSold) s.skip('rule', 'R12'); // unknown traders could tip it over
    if (sold.length >= RULE.R12.minSold) {
      s.add({
        rule: 'R12', severity: 'warn', group: 'smart_money', key: 'fact.top_traders_exited', params: { k: sold.length, n: top.length }, pts: RULE.R12.pts,
        sources: ref(EP.traders, traders.at), actors: sold.slice(0, 3).map((t) => ({ address: t.address, role: 'top_trader' as const })),
      });
    }
  }

  const price = s.take(deep.price, 'R13');
  const chart = s.take(deep.chart, 'R13');
  // The price document arrived without the 24 h change. CoinGecko has none for some established tokens (live: USDC answers a null price and an
  // empty change), and R13 is a pump rule: for an established token the missing figure does not make the verdict partial.
  if (price && price.v.change24hPct === null && !s.established) s.skip('rule', 'R13');
  if (price && chart && price.v.change24hPct !== null && price.v.change24hPct > RULE.R13.priceUpPct) {
    const pts = [...chart.v].sort((a, b) => a.t - b.t);
    const last = pts[pts.length - 1];
    // a token younger than 24 h has its whole life in the window: compare with its first point; an older one needs a point 24 h back
    const young = c.poolCreatedMs !== null && deep.nowMs - c.poolCreatedMs < RULE.R13.lookbackSec * 1000;
    // latest point at least 24 h before the last one; a token younger than 24 h without such a point has its whole life in the window
    const then = last && ([...pts].reverse().find((p) => p.t <= last.t - RULE.R13.lookbackSec * 1000) ?? (young ? pts[0] : undefined));
    if (!last || !then || then === last) s.skip('rule', 'R13'); // history too short to decide
    if (last && then && then !== last && last.n < then.n) {
      s.add({
        rule: 'R13', severity: 'warn', group: 'crowd', key: 'fact.pump_holders_falling', params: { pct: Math.round(price.v.change24hPct), from: then.n, to: last.n }, pts: RULE.R13.pts,
        sources: ref(EP.price, price.at).concat(ref(EP.chart, chart.at)),
      });
    }
  }

  const pnl = s.take(deep.devPnl, 'R16');
  if (pnl && c.dev) {
    const n = pnl.v.filter((t) => t.sells !== null && t.sells > 0 && t.buys === 0).length;
    const unknown = pnl.v.filter((t) => t.buys === null || t.sells === null).length;
    if (n < RULE.R16.minTokens && n + unknown >= RULE.R16.minTokens) s.skip('rule', 'R16'); // rows without counts could tip it over
    if (n >= RULE.R16.minTokens) {
      s.add({ rule: 'R16', severity: 'warn', group: 'creator', key: 'fact.serial_launcher', params: { count: n }, pts: RULE.R16.pts, sources: ref(EP.walletPnl, pnl.at), actors: [{ address: c.dev, role: 'creator' }] });
    }
  }

  const range = s.take(deep.range, 'R18');
  if (range && c.poolCreatedMs === null) s.skip('rule', 'R18');
  if (range && c.poolCreatedMs !== null) {
    const asBuy = range.v.filter((t) => t.kind !== 'sell');
    if (asBuy.some((t) => t.kind === null || t.slot === null || t.out === null || !t.from)) s.skip('rule', 'R18'); // a buy we cannot place or size
    const buys = asBuy.filter((t) => t.kind === 'buy' && t.slot !== null && t.out !== null && t.from);
    if (buys.length) {
      const first = Math.min(...buys.map((t) => t.slot!));
      const early = buys.filter((t) => t.slot! < first + RULE.R18.slots);
      const got = early.reduce((a, t) => a + t.out!, 0);
      if (c.totalSupply === null || c.totalSupply <= 0) s.skip('rule', 'R18');
      else if (got / c.totalSupply > 1) s.skip('rule', 'R18'); // amounts and supply in different units: not comparable, do not guess
      else {
        const pct = (got / c.totalSupply) * 100;
        if (pct >= RULE.R18.supplyPct) {
          const wallets = [...new Set(early.map((t) => t.from!))];
          s.add({
            rule: 'R18', severity: 'warn', group: 'smart_money', key: 'fact.bundled_launch', params: { pct: r1(pct), wallets: wallets.length }, pts: RULE.R18.pts,
            sources: ref(EP.range, range.at), actors: wallets.slice(0, 3).map((a) => ({ address: a, role: 'unknown' as const })),
          });
        }
      }
    }
  }
}
