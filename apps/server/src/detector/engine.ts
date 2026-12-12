// Pure signal engine (SPEC 7.3): typed events in, signals S1-S8 out. No I/O, no timers: time is the `at` of the events.
// Rolling windows per watched object. "State at the window start" (Series.ref) is the reference for every drop, because
// on-chain streams only emit on change: a reserve that sat still for an hour is the reference of the last 2 minutes.
import { EPS, S7_L3_CONFIRM_SAMPLES, THRESHOLDS as T } from './detector.config.js';
import { Series } from './series.js';

export type SignalId = 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7' | 'S8';
export type ObjectKind = 'pool' | 'stable' | 'major';
export type Params = Record<string, string | number>;
export type Signal = { object: string; id: SignalId; level: 1 | 2 | 3; at: number; params: Params; detail: Record<string, unknown> };

export type TrackMeta = {
  kind: ObjectKind;
  /** Constant-product pool (S2 applies). PumpSwap yes; DAMM v2 only when its range is full (not read yet: false). */
  cp?: boolean;
  /** Total supply in token units (S3 supply share). */
  supply?: number;
  creator?: string;
  /** Creator balance in token units at `snapshotAt` (S3 creator rule). */
  creatorBalance?: number;
  /** Time (ms) the creator balance / top holders were read. Sales before it are already in the balance; later ones are not. */
  snapshotAt?: number;
  /** Top holders: wallet -> balance in token units (S6 universe, S3 creator position). */
  topHolders?: Record<string, number>;
  /** Insider set: wallet -> role. */
  insiders?: Record<string, string>;
};

type Base = { object: string; at: number };
export type EngineEvent = Base & (
  /** Vault reserves after a slot. `quoteUsd` = USD value of the whole quote reserve, when known. */
  | { type: 'reserve'; slot: number; base: number; quote: number; quoteUsd?: number }
  /** `sig` = transaction signature (both sources): a signature already held is ignored for as long as its record stays in the window. */
  | { type: 'trade'; sig: string; side: 'buy' | 'sell'; wallet: string; amount: number; usd?: number }
  /** `pct` = removed share of the reserve (CoinGecko events: volume_in_usd / reserve). `provider` = signer of the transaction. */
  | { type: 'liquidity'; kind: 'add' | 'remove'; provider: string; pct?: number }
  /** Price tick (USD). `reserveUsd` = pool reserve_in_usd when the source has it (quote side = half). */
  | { type: 'price'; usd: number; reserveUsd?: number }
  | { type: 'holder'; wallet: string; balance: number }
  | { type: 'insight'; title?: string }
);
type Trade = { at: number; side: 'buy' | 'sell'; wallet: string; amount: number; usd: number };

class Obj {
  base = new Series(); quote = new Series(); rprice = new Series(); ticks = new Series();
  newest = -Infinity; creatorSales: { at: number; amount: number }[] = []; sigs = new Map<string, number>(); sigPrunedAt = -Infinity; // signature -> time it can be forgotten
  trades: Trade[] = []; removals: { at: number; pct?: number; provider: string }[] = [];
  holders = new Map<string, Series>(); lastSlot = -1; quoteUsd?: number;
  constructor(public meta: TrackMeta) { this.seed(); }
  /** Balances known at track time start the holder series (once: a re-track keeps the live windows). */
  seed(): void {
    const known = { ...this.meta.topHolders, ...(this.meta.creator && this.meta.creatorBalance !== undefined ? { [this.meta.creator]: this.meta.creatorBalance } : {}) };
    for (const [w, b] of Object.entries(known)) if (!this.holders.has(w)) { const s = new Series(); s.push(0, b); this.holders.set(w, s); }
  }
}

const ge = (a: number, b: number) => a >= b - EPS;
const gt = (a: number, b: number) => a > b + EPS;
const MAX_WINDOW = Math.max(...Object.values(T).map((x) => x.windowMs)); // series only; creatorWindowMs is not a series window
/** The signature set is scanned at most once per this much event time, or when it grows past SIG_MAX. */
const SIG_PRUNE_MS = 30_000;
const SIG_MAX = 50_000;
const pct = (x: number) => Math.round(x * 100);

export class SignalEngine {
  private objs = new Map<string, Obj>();

  track(object: string, meta: TrackMeta): void {
    const o = this.objs.get(object);
    if (!o) { this.objs.set(object, new Obj(meta)); return; }
    o.meta = meta; o.seed(); // re-read watch/insider data keeps the windows
  }
  untrack(object: string): void { this.objs.delete(object); }
  tracked(object: string): boolean { return this.objs.has(object); }
  /** Number of trade signatures held for an object (tests). */
  signatureCount(object: string): number { return this.objs.get(object)?.sigs.size ?? 0; }
  /** Oldest event (relative to the newest one seen) that can still matter to a signal of this kind. */
  private maxAge(o: Obj, ev: EngineEvent): number {
    switch (ev.type) {
      case 'reserve': return T.s2.windowMs;
      case 'trade': return ev.wallet === o.meta.creator ? T.s3.creatorWindowMs : T.s3.windowMs;
      case 'liquidity': return T.s1.windowMs;
      case 'price': return o.meta.kind === 'pool' ? Math.max(T.s5.windowMs, T.s4.windowMs) : o.meta.kind === 'stable' ? T.s7.windowMs : T.s8.windowMs;
      case 'holder': return T.s6.windowMs;
      case 'insight': return T.s8.windowMs;
    }
  }

  // Attribution events (CoinGecko) carry old block timestamps. The engine evaluates at the NEWEST time it has seen, and an event
  // older than its signal's window (measured from that time) is dropped on arrival, so it cannot satisfy a window it is not in.
  ingest(ev: EngineEvent): Signal[] {
    const o = this.objs.get(ev.object);
    if (!o) return [];
    if (ev.at < o.newest - this.maxAge(o, ev)) return [];
    o.newest = Math.max(o.newest, ev.at);
    const now = o.newest;
    switch (ev.type) {
      case 'reserve':
        if (ev.slot < o.lastSlot) return []; // late notification of an older slot
        o.lastSlot = ev.slot;
        o.base.push(ev.at, ev.base); o.quote.push(ev.at, ev.quote);
        if (ev.base > 0) o.rprice.push(ev.at, ev.quote / ev.base);
        if (ev.quoteUsd !== undefined) o.quoteUsd = ev.quoteUsd;
        break;
      case 'trade': {
        if (o.sigs.has(ev.sig)) return []; // the same transaction from the other source, or listed again
        // kept as long as the longest window that can still use this trade: 24 h for the creator and the insider set, else the S3/S4 window
        o.sigs.set(ev.sig, ev.at + (ev.wallet === o.meta.creator || o.meta.insiders?.[ev.wallet] !== undefined ? T.s3.creatorWindowMs : T.s3.windowMs));
        if (ev.at >= now - T.s3.windowMs) o.trades.push({ at: ev.at, side: ev.side, wallet: ev.wallet, amount: ev.amount, usd: ev.usd ?? 0 });
        if (ev.side === 'sell' && ev.wallet === o.meta.creator) o.creatorSales.push({ at: ev.at, amount: ev.amount });
        const h = o.holders.get(ev.wallet);
        const cur = h?.last()?.[1];
        if (h && cur !== undefined) h.push(ev.at, Math.max(0, cur + (ev.side === 'sell' ? -ev.amount : ev.amount)));
        break;
      }
      case 'liquidity': if (ev.kind === 'remove') o.removals.push({ at: ev.at, pct: ev.pct, provider: ev.provider }); break;
      case 'price':
        o.ticks.push(ev.at, ev.usd);
        if (ev.reserveUsd !== undefined) o.quoteUsd = ev.reserveUsd / 2;
        break;
      case 'holder': o.holders.get(ev.wallet)?.push(ev.at, ev.balance); break;
      case 'insight': break;
    }
    this.prune(o, now);
    return this.evaluate(ev, o, now);
  }

  private prune(o: Obj, now: number): void {
    const cut = now - MAX_WINDOW;
    for (const s of [o.base, o.quote, o.rprice, o.ticks, ...o.holders.values()]) s.prune(cut);
    o.trades = o.trades.filter((t) => t.at >= now - T.s3.windowMs);
    o.removals = o.removals.filter((r) => r.at >= now - T.s1.windowMs);
    o.creatorSales = o.creatorSales.filter((r) => r.at >= now - T.s3.creatorWindowMs);
    if (now - o.sigPrunedAt >= SIG_PRUNE_MS || o.sigs.size > SIG_MAX) { o.sigPrunedAt = now; for (const [k, until] of o.sigs) if (until < now) o.sigs.delete(k); }
  }

  private evaluate(ev: EngineEvent, o: Obj, now: number): Signal[] {
    const mk = (id: SignalId, level: 1 | 2 | 3, params: Params, detail: Record<string, unknown> = {}): Signal => ({ object: ev.object, id, level, at: now, params, detail });
    const out: (Signal | undefined)[] = [];
    if (o.meta.kind === 'pool') {
      if (ev.type === 'reserve' || ev.type === 'liquidity') out.push(this.s1(o, now, mk), this.s2(o, now, mk));
      if (ev.type === 'reserve' || ev.type === 'price') out.push(this.s5(o, now, mk));
      if (ev.type === 'trade' || ev.type === 'holder') out.push(this.s3(o, now, mk), this.s4(o, now, mk), this.s6(o, now, mk));
      if (ev.type === 'price') out.push(this.s4(o, now, mk));
    } else if (o.meta.kind === 'stable') {
      if (ev.type === 'price') out.push(this.s7(o, now, mk));
    } else if (ev.type === 'price' || ev.type === 'insight') {
      out.push(this.s8(o, now, mk, ev.type === 'insight' ? (ev.title ?? '') : undefined));
    }
    return out.filter((s): s is Signal => s !== undefined);
  }

  // S1. Both reserves fall >= dropMin against the SAME reference (the state 2 min ago). A swap moves the reserves in opposite
  // directions, so "both fell" cannot come from a swap: this is the "without a corresponding swap" condition. The level uses the
  // smaller of the two drops. The confirmation (`liquidity_events kind=remove` or the transaction itself) does not gate the
  // signal (the on-chain path is the fast one); it raises `confirmed` and supplies the remover for the insider rule.
  // Removal events carrying `pct` (CoinGecko) also count, summed over the window.
  private s1(o: Obj, now: number, mk: Mk): Signal | undefined {
    const c = T.s1, cut = now - c.windowMs;
    const [b0, q0, b, q] = [o.base.ref(cut), o.quote.ref(cut), o.base.last(), o.quote.last()];
    let drop = 0, since = now;
    if (b0 && q0 && b && q && b0[1] > 0 && q0[1] > 0) {
      const [db, dq] = [1 - b[1] / b0[1], 1 - q[1] / q0[1]];
      if (ge(db, c.dropMin) && ge(dq, c.dropMin)) { drop = Math.min(db, dq); since = o.base.firstBelow(b0[0], b0[1])?.[0] ?? now; }
    }
    const rem = o.removals.filter((r) => r.at >= cut);
    const sum = rem.reduce((a, r) => a + (r.pct ?? 0), 0);
    if (sum > drop) { drop = sum; since = rem.find((r) => r.pct)?.at ?? now; }
    if (!ge(drop, c.dropMin) || drop <= 0) return undefined;
    const remover = [...rem].reverse().find((r) => r.provider)?.provider;
    const insider = remover !== undefined && o.meta.insiders?.[remover] !== undefined;
    const level = ge(drop, c.l3Drop) || (insider && ge(drop, c.insiderL3Drop)) ? 3 : 2;
    return mk('S1', level, { pct: pct(drop), sec: Math.max(1, Math.round((now - since) / 1000)) }, { remover, insider, confirmed: rem.length > 0 });
  }

  // S2. CP pool: quote reserve ~ sqrt(price). expected fall = 1 - sqrt(p/p0), actual fall = 1 - q/q0, both against the state 5 min ago;
  // price = quote/base from the reserve stream. Excess strictly above 10 pp -> L2, strictly above 25 pp -> L3.
  private s2(o: Obj, now: number, mk: Mk): Signal | undefined {
    if (!o.meta.cp) return undefined;
    const c = T.s2, cut = now - c.windowMs;
    const [q0, p0, q, p] = [o.quote.ref(cut), o.rprice.ref(cut), o.quote.last(), o.rprice.last()];
    if (!q0 || !p0 || !q || !p || q0[1] <= 0 || p0[1] <= 0) return undefined;
    const excess = (1 - q[1] / q0[1]) - (1 - Math.sqrt(p[1] / p0[1]));
    if (!gt(excess, c.excessL2)) return undefined;
    return mk('S2', gt(excess, c.excessL3) ? 3 : 2, { pp: pct(excess) });
  }

  // S3. Sales by the insider set within 5 min. L2: sold USD >= 10% of the quote reserve (USD) or sold tokens >= 2% of supply.
  // L3: >= 3 distinct insiders each sold at least S3_MIN_INSIDER_SALE_SHARE of the quote reserve themselves (no volume gate; the
  // share is the dust filter; without a USD reserve the same share of the supply is used), or the creator sold >= 50% of the
  // position at the start of the window (snapshot + sales made before it), cumulatively over S3_CREATOR_WINDOW_MS (not only the last 5 min).
  private s3(o: Obj, now: number, mk: Mk): Signal | undefined {
    const c = T.s3, cut = now - c.windowMs, ins = o.meta.insiders ?? {};
    const sales = o.trades.filter((t) => t.side === 'sell' && t.at >= cut && ins[t.wallet] !== undefined);
    const cs = o.creatorSales.filter((x) => x.at >= now - c.creatorWindowMs);
    // Position at the window start = the snapshot balance + the creator's sales of the window made before the snapshot (it already reflects them).
    const snap = o.meta.snapshotAt ?? -Infinity;
    const pos = o.meta.creatorBalance === undefined ? undefined : o.meta.creatorBalance + cs.filter((x) => x.at < snap).reduce((a, x) => a + x.amount, 0);
    const creatorSold = pos && pos > 0 ? cs.reduce((a, x) => a + x.amount, 0) / pos : 0;
    const creatorL3 = ge(creatorSold, c.creatorSoldL3) && cs.length > 0;
    if (!sales.length && !creatorL3) return undefined;
    const by = new Map<string, { usd: number; tokens: number }>();
    for (const t of sales) { const x = by.get(t.wallet) ?? { usd: 0, tokens: 0 }; x.usd += t.usd; x.tokens += t.amount; by.set(t.wallet, x); }
    const usd = sales.reduce((a, t) => a + t.usd, 0), tokens = sales.reduce((a, t) => a + t.amount, 0);
    const byReserve = o.quoteUsd !== undefined && o.quoteUsd > 0 && ge(usd, c.quoteReserveShare * o.quoteUsd);
    const bySupply = o.meta.supply !== undefined && o.meta.supply > 0 && ge(tokens, c.supplyShare * o.meta.supply);
    const big = [...by.values()].filter((x) => o.quoteUsd !== undefined && o.quoteUsd > 0 ? ge(x.usd, c.minInsiderSaleShare * o.quoteUsd)
      : o.meta.supply !== undefined && o.meta.supply > 0 && ge(x.tokens, c.minInsiderSaleShare * o.meta.supply)).length;
    const l3 = big >= c.insidersL3 || creatorL3;
    if (!l3 && !byReserve && !bySupply) return undefined;
    const firstAt = Math.min(sales[0]?.at ?? Infinity, creatorL3 ? cs[0]!.at : Infinity);
    return mk('S3', l3 ? 3 : 2, { k: Math.max(1, by.size), n: Object.keys(ins).length, usd: Math.round(usd), ago: Math.max(0, Math.round((now - firstAt) / 1000)) }, { creatorSold });
  }

  // S4. m5 sellers/buyers >= 3 (distinct wallets, and at least 3 sellers) and sell volume >= 2x buy volume -> L1;
  // with the price down >= 15% against the start of the 5-minute window -> L2.
  private s4(o: Obj, now: number, mk: Mk): Signal | undefined {
    const c = T.s4, cut = now - c.windowMs;
    const tr = o.trades.filter((t) => t.at >= cut);
    const sellers = new Set(tr.filter((t) => t.side === 'sell').map((t) => t.wallet)).size;
    const buyers = new Set(tr.filter((t) => t.side === 'buy').map((t) => t.wallet)).size;
    const vol = (s: 'buy' | 'sell') => tr.filter((t) => t.side === s).reduce((a, t) => a + t.usd, 0);
    if (sellers < c.minSellers || !ge(sellers, c.sellerBuyerRatio * buyers) || !ge(vol('sell'), c.volumeRatio * vol('buy')) || vol('sell') <= 0) return undefined;
    const fall = this.fall(this.px(o, now), cut, now);
    return mk('S4', ge(fall?.drop ?? 0, c.priceDropL2) ? 2 : 1, { sellers, buyers, pct: pct(fall?.drop ?? 0) });
  }

  // S5. Price down >= 30% against its value at the start of the 60 s window -> L3 (a +50% then -30% swing that nets out does not fire).
  private s5(o: Obj, now: number, mk: Mk): Signal | undefined {
    const f = this.fall(this.px(o, now), now - T.s5.windowMs, now);
    return f && ge(f.drop, T.s5.drop) ? mk('S5', 3, { pct: pct(f.drop), sec: Math.max(1, Math.round((now - f.startAt) / 1000)) }) : undefined;
  }

  // S6. A top-N holder sold >= 25% of the balance held at the window start (trades of the wallet and holder snapshots feed the series).
  private s6(o: Obj, now: number, mk: Mk): Signal | undefined {
    const top = Object.keys(o.meta.topHolders ?? {}).slice(0, T.s6.topN);
    let best: { w: string; s: number } | undefined;
    for (const w of top) { const s = this.soldShare(o.holders.get(w), now - T.s6.windowMs); if (ge(s, T.s6.soldShare) && s > (best?.s ?? 0)) best = { w, s }; }
    return best ? mk('S6', 1, { pct: pct(best.s), wallet: best.w.slice(0, 4) + '...' + best.w.slice(-4) }, { wallet: best.w }) : undefined;
  }

  // S7. |price - 1|: > 3% on the last S7_L3_CONFIRM_SAMPLES consecutive samples -> L3; > 1% on every sample of the last 5 min (a sample must predate the window,
  // so the whole span is covered) -> L2.
  private s7(o: Obj, now: number, mk: Mk): Signal | undefined {
    const last = o.ticks.last();
    if (!last) return undefined;
    const dev = (v: number) => Math.abs(v - 1);
    const params = { dev: Math.round(dev(last[1]) * 1000) / 10, price: last[1] };
    const tail = o.ticks.tail(S7_L3_CONFIRM_SAMPLES);
    if (tail.length >= S7_L3_CONFIRM_SAMPLES && tail.every((x) => gt(dev(x[1]), T.s7.devL3))) return mk('S7', 3, params);
    const cut = now - T.s7.windowMs, start = o.ticks.ref(cut);
    if (!start || start[0] > cut) return undefined;
    const all = [start, ...o.ticks.samplesAfter(cut)];
    return all.every((x) => gt(dev(x[1]), T.s7.devL2)) ? mk('S7', 2, params) : undefined;
  }

  // S8. Majors/SKR: fall against the price an hour ago: >= 10% L1, >= 15% L2, >= 25% L3. A new insight -> L1.
  private s8(o: Obj, now: number, mk: Mk, insight: string | undefined): Signal | undefined {
    const f = this.fall(o.ticks, now - T.s8.windowMs, now);
    const c = T.s8, d = f?.drop ?? 0;
    const level = ge(d, c.dropL3) ? 3 : ge(d, c.dropL2) ? 2 : ge(d, c.dropL1) ? 1 : 0;
    if (!level && insight === undefined) return undefined;
    return mk('S8', Math.max(level, insight === undefined ? 0 : 1) as 1 | 2 | 3, { pct: pct(d) }, { insight });
  }

  private px(o: Obj, now: number): Series {
    const r = o.rprice.last();
    return r && now - r[0] <= T.s5.windowMs ? o.rprice : o.ticks;
  }
  /** Drop of the latest sample against the price at the start of the window (the state in force at `cut`). */
  private fall(s: Series, cut: number, now: number): { drop: number; startAt: number } | undefined {
    const start = s.ref(cut), cur = s.last();
    if (!start || !cur || start[1] <= 0 || cur[0] > now) return undefined;
    return { drop: Math.max(0, 1 - cur[1] / start[1]), startAt: Math.max(start[0], cut) };
  }
  private soldShare(s: Series | undefined, cut: number): number {
    const start = s?.ref(cut), cur = s?.last();
    return start && cur && start[1] > 0 ? Math.max(0, 1 - cur[1] / start[1]) : 0;
  }
}
type Mk = (id: SignalId, level: 1 | 2 | 3, params: Params, detail?: Record<string, unknown>) => Signal;
