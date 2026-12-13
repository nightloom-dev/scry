// Raw CoinGecko (GeckoTerminal onchain) response shapes -> detector inputs. Shared by the live workers and the drill replay,
// so a recorded pack goes through exactly the code the live path uses. Field names follow the CoinGecko onchain API;
// the wrappers of top_holders / top_traders (`attributes.holders` / `attributes.traders`) are an assumption until real packs exist.
import { INSIDER } from './detector.config.js';

type Attrs = Record<string, unknown>;
type Doc = { data?: { attributes?: Attrs } | { attributes?: Attrs }[] };
const attrsList = (doc: unknown): Attrs[] => {
  const d = (doc as Doc | undefined)?.data;
  return (Array.isArray(d) ? d : d ? [d] : []).map((x) => x.attributes ?? {});
};
const num = (v: unknown): number => (v === null || v === undefined || v === '' ? NaN : Number(v));
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

export type CgTrade = { sig?: string; at: number; side: 'buy' | 'sell'; wallet: string; amount: number; usd: number };
export function parseTrades(doc: unknown): CgTrade[] {
  const out: CgTrade[] = [];
  for (const a of attrsList(doc)) {
    const side = a.kind === 'buy' || a.kind === 'sell' ? a.kind : undefined;
    const at = Date.parse(String(a.block_timestamp)), wallet = str(a.tx_from_address);
    const amount = num(side === 'sell' ? a.from_token_amount : a.to_token_amount), usd = num(a.volume_in_usd);
    if (side && wallet && Number.isFinite(at) && Number.isFinite(amount)) out.push({ sig: str(a.tx_hash), at, side, wallet, amount, usd: Number.isFinite(usd) ? usd : 0 });
  }
  return out;
}

export type CgLiquidity = { sig?: string; at: number; kind: 'add' | 'remove'; provider: string; usd: number };
export function parseLiquidityEvents(doc: unknown): CgLiquidity[] {
  const out: CgLiquidity[] = [];
  for (const a of attrsList(doc)) {
    const at = Date.parse(String(a.block_timestamp)), provider = str(a.tx_from_address), usd = num(a.volume_in_usd);
    if ((a.kind === 'add' || a.kind === 'remove') && provider && Number.isFinite(at)) out.push({ sig: str(a.tx_hash), at, kind: a.kind, provider, usd: Number.isFinite(usd) ? usd : 0 });
  }
  return out;
}

/** ohlcv_list rows are [unix seconds, o, h, l, c, v]; the close of each candle is the tick. */
export function parseOhlcv(doc: unknown): { at: number; close: number }[] {
  const list = (attrsList(doc)[0]?.ohlcv_list ?? []) as unknown[][];
  return list.map((r) => ({ at: num(r[0]) * 1000, close: num(r[4]) })).filter((r) => Number.isFinite(r.at) && Number.isFinite(r.close)).sort((a, b) => a.at - b.at);
}

export const parseReserveUsd = (doc: unknown): number | undefined => { const v = num(attrsList(doc)[0]?.reserve_in_usd); return Number.isFinite(v) ? v : undefined; };

export type TokenFacts = { creator?: string; supply?: number };
export function parseTokenInfo(doc: unknown): TokenFacts {
  const a = attrsList(doc)[0] ?? {};
  const supply = num(a.normalized_total_supply);
  return { creator: str(a.developer_address), supply: Number.isFinite(supply) ? supply : undefined };
}

export type Holder = { address: string; label?: string; amount: number; pct?: number };
export const parseHolders = (doc: unknown): Holder[] =>
  ((attrsList(doc)[0]?.holders ?? []) as Attrs[]).flatMap((h) => { const address = str(h.address), amount = num(h.amount); const pct = num(h.percentage); return address && Number.isFinite(amount) ? [{ address, label: str(h.label), amount, pct: pct > 0 ? pct : undefined }] : []; });
export type Trader = { address: string; pnl: number; balance: number };
export const parseTraders = (doc: unknown): Trader[] =>
  ((attrsList(doc)[0]?.traders ?? []) as Attrs[]).flatMap((t) => { const address = str(t.address); return address ? [{ address, pnl: num(t.realized_pnl_usd), balance: num(t.token_balance) }] : []; });

/** `/info` has no supply (S4), but top_holders rows carry `amount` and `percentage` in the same normalised units as top_traders `token_balance`: supply = amount * 100 / percentage, from the row with the largest percentage (finest rounding). */
export function supplyFromHolders(holders: Holder[]): number | undefined {
  let best: Holder | undefined;
  for (const h of holders) if (h.pct && h.amount > 0 && (!best || h.pct > best.pct!)) best = h;
  return best ? (best.amount * 100) / best.pct! : undefined;
}

export type InsiderSet = { insiders: Record<string, string>; topHolders: Record<string, number>; creator?: string; creatorBalance?: number; supply?: number };
/** SPEC 7.2 point 3: developer + top-20 holders without pools/exchanges + traders with PnL > $1000 or a big balance + top-5 LPs by volume. */
export function buildInsiderSet(a: { info: TokenFacts; holders: Holder[]; traders: Trader[]; lpAdds: CgLiquidity[] }): InsiderSet {
  const insiders: Record<string, string> = {};
  const { creator } = a.info;
  const supply = a.info.supply ?? supplyFromHolders(a.holders);
  if (creator) insiders[creator] = 'dev';
  const real = a.holders.filter((h) => !(h.label && INSIDER.nonInsiderLabel.test(h.label))).slice(0, INSIDER.holders);
  for (const h of real) insiders[h.address] ??= 'holder';
  for (const t of a.traders) if (t.pnl > INSIDER.minRealizedPnlUsd || (supply !== undefined && t.balance >= INSIDER.bigBalanceShare * supply)) insiders[t.address] ??= 'trader';
  const byLp = new Map<string, number>();
  for (const e of a.lpAdds) if (e.kind === 'add') byLp.set(e.provider, (byLp.get(e.provider) ?? 0) + e.usd);
  for (const [p] of [...byLp].sort((x, y) => y[1] - x[1]).slice(0, INSIDER.lpTop)) insiders[p] ??= 'lp';
  const topHolders = Object.fromEntries(real.slice(0, 10).map((h) => [h.address, h.amount]));
  return { insiders, topHolders, creator, creatorBalance: creator ? a.holders.find((h) => h.address === creator)?.amount : undefined, supply };
}
