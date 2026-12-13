// Parsers of the deep-path CoinGecko documents (SPEC 5.3). Pool volumes, trades/range and top_traders are checked against live
// answers (spike S4), the rest follows the spec: each parser returns null for a wrong container so the rule is skipped and the verdict is partial.
import { addrOf, attrsOf, byAddress, isObj, ms, num, rowsAt, str } from './parse.js';
import type { DevToken, Holder, LiqEvent, Point, PoolData, Price, Trade, Trader } from './types.js';

export const parsePrice = (doc: unknown, mint: string): Price | null =>
  attrsOf(doc) ? { priceUsd: byAddress(doc, 'token_prices', mint), change24hPct: byAddress(doc, 'h24_price_change_percentage', mint) } : null;

export function parseHolders(doc: unknown): Holder[] | null {
  const rows = rowsAt(doc, 'data.attributes.holders', 'data.holders');
  return rows && rows.every((r) => addrOf(r.address)) ? rows.map((r) => ({ address: addrOf(r.address)!, label: str(r.label), pct: num(r.percentage) })) : null; // a row with a bad address: shape unexpected
}

export function parseTraders(doc: unknown): Trader[] | null {
  const rows = rowsAt(doc, 'data.attributes.traders', 'data.traders');
  return rows && rows.every((r) => addrOf(r.address)) ? rows.map((r) => ({ address: addrOf(r.address)!, buy: num(r.total_buy_token_amount), sell: num(r.total_sell_token_amount) })) : null;
}

export function parseChart(doc: unknown): Point[] | null {
  const a = attrsOf(doc);
  const list = a?.token_holders_list;
  if (!Array.isArray(list)) return null;
  const pts: Point[] = [];
  for (const p of list) {
    const t = Array.isArray(p) ? ms(p[0]) : isObj(p) ? ms(p.timestamp ?? p.ts) : null;
    const n = Array.isArray(p) ? num(p[1]) : isObj(p) ? num(p.count ?? p.holders) : null;
    if (t !== null && n !== null) pts.push({ t, n });
  }
  return pts;
}

export function parsePool(doc: unknown): PoolData | null {
  const a = attrsOf(doc);
  if (!a) return null;
  const m5 = isObj(a.transactions) && isObj(a.transactions.m5) ? a.transactions.m5 : {};
  // live shape (spike S4): `buy_volume_usd` / `sell_volume_usd` are top-level maps by window ({ m5: '12.3', ... })
  const win = (k: string) => (isObj(a[k]) ? num(a[k].m5) : null);
  const buy = win('buy_volume_usd');
  const sell = win('sell_volume_usd');
  return {
    reserveUsd: num(a.reserve_in_usd), createdAtMs: ms(a.pool_created_at), lockedPct: num(a.locked_liquidity_percentage),
    buyers5: num(m5.buyers), sellers5: num(m5.sellers), net5Usd: buy !== null && sell !== null ? buy - sell : null,
  };
}

export function parseLiq(doc: unknown): LiqEvent[] | null {
  const rows = rowsAt(doc, 'data');
  return rows && rows.map((r) => ({ remove: str(r.kind) === null ? null : /remove/i.test(str(r.kind)!), from: addrOf(r.tx_from_address), usd: num(r.volume_in_usd), at: ms(r.block_timestamp) }));
}

export function parseTrades(doc: unknown): Trade[] | null {
  const rows = rowsAt(doc, 'data');
  return rows && rows.map((r) => {
    const k = str(r.kind)?.toLowerCase();
    return {
      from: addrOf(r.tx_from_address), kind: k === 'buy' || k === 'sell' ? k : null, usd: num(r.volume_in_usd), out: num(r.to_token_amount),
      at: ms(r.block_timestamp), slot: num(r.block_number), hash: str(r.tx_hash),
    };
  });
}

export function parseDevPnl(doc: unknown): DevToken[] | null {
  const rows = rowsAt(doc, 'data.attributes.token_stats', 'data.attributes.tokens');
  return rows && rows.map((r) => ({ buys: num(r.total_buy_count), sells: num(r.total_sell_count) }));
}
