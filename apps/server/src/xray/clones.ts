// Original and clones of a ticker (SPEC 5.4.2) and rule R11. Used by the ticker route and by the deep verdict.
import { CgError, type CgClient } from '../cg/client.js';
import { CG_TTL } from '../cg/ttl.js';
import { EP, NET } from './endpoints.js';
import { addrOf, attrsOf, isObj, iso, logoOf, ms, num, rowsAt, str, txt, type Obj } from './parse.js';
import { CLONE_SCORE, PENALTY, RULE } from './rules.config.js';
import { ref, type Sink, type Slot, type SrcRef } from './sink.js';

export type Cand = {
  address: string; symbol: string; name: string | null; logoUrl: string | null; reserveUsd: number | null; priceUsd: number | null;
  createdAtMs: number | null; holders: number | null; coinId: string | null; gtVerified: boolean | null;
};
/** `complete` is false when a page or a batch failed: the list may miss clones. */
export type CloneSet = { symbol: string; cands: Cand[]; complete: boolean; at: string; sources: SrcRef[] };
export type Ranked = { c: Cand; score: number };

const log = (x: number | null, cap: number) => (x === null || x <= 1 ? 0 : Math.min(1, Math.log10(x) / Math.log10(cap)));
/** The token with every unknown scored term at its maximum (the caps in the config). */
const bestCase = (c: Cand, now: number): Cand => ({
  ...c, reserveUsd: c.reserveUsd ?? CLONE_SCORE.reserveCapUsd, holders: c.holders ?? CLONE_SCORE.holdersCap, gtVerified: c.gtVerified ?? true,
  createdAtMs: c.createdAtMs ?? now - CLONE_SCORE.ageCapHours * 3_600_000,
});

export function scoreOf(c: Cand, now: number): number {
  const S = CLONE_SCORE;
  const ageH = c.createdAtMs === null ? 0 : Math.max(0, now - c.createdAtMs) / 3_600_000;
  return S.coinId * Number(!!c.coinId) + S.gtVerified * Number(c.gtVerified === true) + S.reserve * log(c.reserveUsd, S.reserveCapUsd)
    + S.age * Math.min(1, ageH / S.ageCapHours) + S.holders * log(c.holders, S.holdersCap);
}

export function rank(cands: Cand[], now: number): { ranked: Ranked[]; ambiguous: boolean } {
  const ranked = cands.map((c) => ({ c, score: scoreOf(c, now) })).sort((a, b) => b.score - a.score);
  return { ranked, ambiguous: ranked.length > 1 && ranked[0]!.score - ranked[1]!.score < RULE.R11.ambiguousGap };
}

const tokenId = (v: unknown): string | null => {
  const id = isObj(v) && isObj(v.data) ? str(v.data.id) : null;
  return id ? id.replace(/^solana_/, '') : null;
};

/** Candidates from the pool search: base tokens whose symbol equals `symbol` (case-insensitive), best pool per token. */
export function parseSearch(doc: unknown, symbol: string): Cand[] | null {
  if (!isObj(doc) || !Array.isArray(doc.data)) return null;
  const incl = new Map<string, Obj>();
  for (const i of Array.isArray(doc.included) ? doc.included : []) if (isObj(i) && str(i.id) && isObj(i.attributes)) incl.set(i.id as string, i.attributes);
  const out = new Map<string, Cand>();
  for (const p of doc.data) {
    if (!isObj(p) || !isObj(p.attributes)) continue;
    const base = isObj(p.relationships) ? addrOf(tokenId(p.relationships.base_token)) : null;
    const t = base ? incl.get(`solana_${base}`) : undefined;
    if (!base || !t || txt(t.symbol)?.toLowerCase() !== symbol.toLowerCase()) continue;
    const reserve = num(p.attributes.reserve_in_usd);
    const created = ms(p.attributes.pool_created_at);
    const prev = out.get(base);
    out.set(base, {
      address: base, symbol: txt(t.symbol)!, name: txt(t.name), logoUrl: logoOf(t.image_url), coinId: str(t.coingecko_coin_id) ?? prev?.coinId ?? null,
      reserveUsd: Math.max(reserve ?? 0, prev?.reserveUsd ?? 0) || (reserve ?? prev?.reserveUsd ?? null),
      createdAtMs: created !== null && prev?.createdAtMs != null ? Math.min(created, prev.createdAtMs) : created ?? prev?.createdAtMs ?? null,
      priceUsd: null, holders: null, gtVerified: null,
    });
  }
  return [...out.values()];
}

const rawCount = (doc: unknown) => (isObj(doc) && Array.isArray(doc.data) ? doc.data.length : 0);

/**
 * Candidates for `symbol`. Search pages are read until one comes back short (at most `maxPages`); `exclude` (the token being
 * checked, whose data the caller already has) is left out of the candidates and of the extra calls.
 */
export async function loadCandidates(cg: CgClient, symbol: string, now: number, maxPages: number = CLONE_SCORE.searchPages, exclude?: string, timeoutMs?: number): Promise<CloneSet> {
  const sources: SrcRef[] = [];
  const page = (i: number) => cg.get('/onchain/search/pools', { query: symbol, network: 'solana', include: 'base_token,quote_token,dex', page: i }, { ttlSec: CG_TTL.searchPools, priority: 1, ...(timeoutMs ? { timeoutMs } : {}) });
  const head = await page(1); // a failed first page fails the whole load
  const rest = rawCount(head.data) >= CLONE_SCORE.searchPageSize ? await Promise.allSettled(Array.from({ length: Math.max(0, maxPages - 1) }, (_, i) => page(i + 2))) : [];
  const pages = [{ status: 'fulfilled' as const, value: head }, ...rest];
  const last = pages[pages.length - 1]!;
  // a full last page below the full depth: more pool results exist and the candidate list is cut
  let complete = !(maxPages < CLONE_SCORE.searchPages && last.status === 'fulfilled' && rawCount(last.value.data) >= CLONE_SCORE.searchPageSize);
  const byAddr = new Map<string, Cand>();
  for (const p of pages) {
    const rows = p.status === 'fulfilled' ? parseSearch(p.value.data, symbol) : null;
    if (!rows || p.status !== 'fulfilled') { complete = false; continue; }
    sources.push(...ref(EP.search, p.value.fetchedAt));
    for (const c of rows) {
      if (c.address === exclude) continue;
      const prev = byAddr.get(c.address);
      const created = Math.min(c.createdAtMs ?? Infinity, prev?.createdAtMs ?? Infinity);
      byAddr.set(c.address, !prev ? c : { ...c, reserveUsd: Math.max(c.reserveUsd ?? 0, prev.reserveUsd ?? 0) || null, coinId: c.coinId ?? prev.coinId, createdAtMs: created === Infinity ? null : created });
    }
  }
  if (!sources.length) throw new CgError('http', 'search/pools: unexpected shape');
  const cands = [...byAddr.values()].sort((a, b) => (b.reserveUsd ?? 0) - (a.reserveUsd ?? 0));
  const batch = cands.slice(0, CLONE_SCORE.multiMax);
  // The calls run together; their answers are applied in the base's fixed order (multi first, then the infos in candidate order), so `sources`
  // and the precedence of `coinId` never depend on which answer arrives first.
  const multiP = batch.length ? cg.get(`${NET}/tokens/multi/${batch.map((c) => c.address).join(',')}`, {}, { ttlSec: CG_TTL.tokensMulti, priority: 1, ...(timeoutMs ? { timeoutMs } : {}) }).then((v) => ({ v }), () => null) : Promise.resolve(undefined);
  const infoP = Promise.all(batch.slice(0, CLONE_SCORE.infoTopN).map((c) =>
    cg.get(`${NET}/tokens/${c.address}/info`, {}, { ttlSec: CG_TTL.tokenInfo, priority: 1, ...(timeoutMs ? { timeoutMs } : {}) }).then((v) => ({ c, v }), () => ({ c, v: null }))));
  const [multi, infos] = await Promise.all([multiP, infoP]);
  if (multi === null) complete = false;
  else if (multi) {
    const rows = rowsAt(multi.v.data, 'data');
    if (!rows) complete = false;
    else {
      sources.push(...ref(EP.multi, multi.v.fetchedAt));
      for (const r of rows) {
        const c = byAddr.get(addrOf(r.address) ?? '');
        if (!c) continue;
        c.priceUsd = num(r.price_usd);
        c.coinId = c.coinId ?? str(r.coingecko_coin_id);
        c.logoUrl = c.logoUrl ?? logoOf(r.image_url);
      }
    }
  }
  for (const { c, v } of infos) {
    if (!v) { complete = false; continue; }
    const a = attrsOf(v.data);
    if (!a) { complete = false; continue; }
    sources.push(...ref(EP.info, v.fetchedAt));
    c.gtVerified = typeof a.gt_verified === 'boolean' ? a.gt_verified : null;
    c.coinId = c.coinId ?? str(a.coingecko_coin_id);
    c.holders = isObj(a.holders) ? num(a.holders.count) : null;
  }
  return { symbol, cands, complete, at: iso(now), sources };
}

/** R11. Returns the token status this implies: CLONE, ORIGINAL (clones exist and this one is the canonical), or null. */
export function cloneRule(s: Sink, slot: Slot<CloneSet>, self: Cand, now: number, extra: { top10?: number | null }): 'CLONE' | 'ORIGINAL' | null {
  const g = s.take(slot);
  if (!g) return null;
  if (!g.v.complete) s.skip('clones_incomplete');
  const unknown = self.reserveUsd === null || self.createdAtMs === null || self.holders === null || self.gtVerified === null;
  const others = g.v.cands.filter((c) => c.address !== self.address);
  // unknown own figures score 0 in `scoreOf` (worst case); the best case puts each at its maximum. They must agree to decide.
  const worst = rank([...others, self], now);
  const best = unknown ? rank([...others, bestCase(self, now)], now) : worst;
  if (worst.ranked.length < 2) return null;
  const verdict = (r: typeof worst) => {
    const top = r.ranked[0]!;
    const me = r.ranked.find((x) => x.c.address === self.address)!;
    return { top: top.c.address === self.address, clone: top.c.address !== self.address && top.score - me.score >= RULE.R11.ambiguousGap };
  };
  const w = verdict(worst), b = verdict(best);
  if (w.clone !== b.clone) { s.skip('clones_depend_on_missing_figures'); return null; } // the outcome depends on the missing figures
  const params = { symbol: self.symbol, count: worst.ranked.length };
  const sources = g.v.sources.length ? g.v.sources : ref(EP.search, g.at);
  if (w.clone) {
    const age = self.createdAtMs === null ? null : Math.max(0, Math.round((now - self.createdAtMs) / 1000));
    s.add({
      rule: 'R11', severity: 'critical', group: 'context', key: 'fact.clone', sources, pts: PENALTY.critical,
      params: { ...params, ...(age !== null ? { age } : {}), ...(extra.top10 != null ? { top10: Math.round(extra.top10) } : {}) },
    });
    return 'CLONE';
  }
  if (unknown) return w.top && b.top ? 'ORIGINAL' : null; // not a clone either way; no ambiguity claim from guessed figures
  if (worst.ambiguous) { s.add({ rule: 'R11', severity: 'info', group: 'context', key: 'fact.clone_ambiguous', params, sources }); return null; }
  return w.top ? 'ORIGINAL' : null;
}
