// Parsers of the wallet documents (SPEC 5.6). Field names follow the spec; shapes are NOT recorded from live responses (spike S4).
import { Address } from '@scry/shared';
import { addrOf, attrsOf, isObj, ms, num, rowsAt, str, txt, type Obj } from './parse.js';

export type WalletTokenStat = { mint: string; symbol: string | null; realized: number | null; buy: number | null; sell: number | null; sells: number | null; avgEntryUsd: number | null; unrealized: number | null };
export type Pnl = { realized: number | null; unrealized: number | null; tokens: WalletTokenStat[] };
export type WTrade = { hash: string | null; at: number | null; kind: 'buy' | 'sell'; amount: number | null };
export type Transfer = { hash: string; from: string; amount: number; at: number };
export type Balance = { mint: string; symbol: string | null; amount: number | null; unpriced: boolean; valueUsd: number | null; native: boolean };

const mintOf = (r: Obj) => [r.token_address, r.address, r.mint].map(str).find((x): x is string => !!x && Address.safeParse(x).success) ?? null;

export function parsePnl(doc: unknown): Pnl | null {
  const a = attrsOf(doc);
  if (!a) return null;
  const rows = rowsAt(doc, 'data.attributes.token_stats', 'data.attributes.tokens') ?? [];
  return {
    realized: num(a.total_realized_pnl_usd), unrealized: num(a.total_unrealized_pnl_usd),
    tokens: rows.flatMap((r) => {
      const mint = mintOf(r);
      return mint ? [{ mint, symbol: txt(r.symbol), realized: num(r.realized_pnl_usd), buy: num(r.total_buy_token_amount), sell: num(r.total_sell_token_amount), sells: num(r.total_sell_count), avgEntryUsd: num(r.average_buy_price_usd), unrealized: num(r.unrealized_pnl_usd) }] : [];
    }),
  };
}

export function parseBalances(doc: unknown): Balance[] | null {
  const rows = rowsAt(doc, 'data', 'data.attributes.balances', 'data.attributes.tokens');
  return rows && rows.flatMap((r) => {
    const mint = mintOf(r);
    return mint ? [{ mint, symbol: txt(r.symbol), amount: num(r.balance ?? r.amount ?? r.token_balance), unpriced: r.value_usd === null, valueUsd: num(r.value_usd), native: r.token_type === 'native' }] : [];
  });
}

/** Wallet trades of `token`: buy when the token is received (`to_token_address`), sell when it is given (`from_token_address`). */
export function parseWalletTrades(doc: unknown, token: string): WTrade[] | null {
  const rows = rowsAt(doc, 'data');
  return rows && rows.flatMap((r) => {
    const kind = str(r.to_token_address) === token ? 'buy' : str(r.from_token_address) === token ? 'sell' : null;
    if (!kind) return [];
    return [{ hash: str(r.tx_hash), at: ms(r.block_timestamp), kind, amount: num(kind === 'buy' ? r.to_token_amount : r.from_token_amount) }];
  });
}

export function parseTransfers(doc: unknown): Transfer[] | null {
  const rows = rowsAt(doc, 'data');
  return rows && rows.flatMap((r) => {
    const from = str(r.from_address ?? r.tx_from_address);
    const hash = str(r.tx_hash);
    const amount = num(r.amount ?? r.token_amount);
    const at = ms(r.block_timestamp);
    return from && Address.safeParse(from).success && hash && amount !== null && at !== null ? [{ hash, from, amount, at }] : [];
  });
}

/** A page of a list answer: the rows and whether CoinGecko says there are older ones (`meta.next_cursor`). A document without `meta` counts as complete. */
export type Page<T> = { rows: T[]; more: boolean };
const moreOf = (doc: unknown) => isObj(doc) && isObj(doc.meta) && str(doc.meta.next_cursor) !== null;

/** One swap of the wallet over all tokens (no `token` filter): both legs. */
export type SwapRow = { hash: string | null; at: number | null; fromMint: string | null; toMint: string | null; fromAmount: number | null; toAmount: number | null; usd: number | null };
export function parseSwaps(doc: unknown): Page<SwapRow> | null {
  const rows = rowsAt(doc, 'data');
  return rows && { more: moreOf(doc), rows: rows.map((r) => ({
    hash: str(r.tx_hash), at: ms(r.block_timestamp), fromMint: addrOf(r.from_token_address), toMint: addrOf(r.to_token_address),
    fromAmount: num(r.from_token_amount), toAmount: num(r.to_token_amount), usd: num(r.volume_in_usd),
  })) };
}

/** One transfer of the wallet over all tokens and both directions; `from` and `to` are the two parties, `dir` is as the wallet sees it. */
export type TransferRow = { hash: string | null; at: number | null; dir: 'in' | 'out' | null; from: string | null; to: string | null; mint: string | null };
export function parseTransferRows(doc: unknown, wallet: string): Page<TransferRow> | null {
  const rows = rowsAt(doc, 'data');
  return rows && { more: moreOf(doc), rows: rows.map((r) => {
    const from = addrOf(r.from_address ?? r.tx_from_address), to = addrOf(r.to_address);
    const dir = r.direction === 'in' || r.direction === 'out' ? r.direction : to === wallet ? 'in' : from === wallet ? 'out' : null;
    return { hash: str(r.tx_hash), at: ms(r.block_timestamp), dir, from, to, mint: addrOf(r.token_address) };
  }) };
}
