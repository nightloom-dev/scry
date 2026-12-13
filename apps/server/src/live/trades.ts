import { parseTrades } from '../detector/cgshapes.js';
import { arr, obj } from '../cg/parse.js';

export type LiveTrade = {
  /** Dedupe key: the CoinGecko trade `id` (one per swap; a transaction may hold several), else the row's own values. */
  key: string;
  tx: string; at: string; atMs: number; side: 'buy' | 'sell'; usd: number; wallet: string;
  /** USD price of each side of the pool at this trade, by token address. */
  prices: Record<string, number>;
};

/** `pools/{pool}/trades` (newest first) -> trades oldest first. Rows without a transaction hash are dropped. */
export function parseLiveTrades(doc: unknown): LiveTrade[] {
  const out: LiveTrade[] = [];
  for (const row of arr(obj(doc).data)) {
    const t = parseTrades({ data: [row] })[0];
    if (!t?.sig) continue;
    const a = obj(obj(row).attributes);
    const id = obj(row).id;
    const prices: Record<string, number> = {};
    for (const [addr, p] of [[a.from_token_address, a.price_from_in_usd], [a.to_token_address, a.price_to_in_usd]] as const) {
      const n = Number(p);
      if (typeof addr === 'string' && p !== null && p !== undefined && p !== '' && Number.isFinite(n)) prices[addr] = n;
    }
    out.push({ key: typeof id === 'string' && id !== '' ? id : `${t.sig}|${t.at}|${t.side}|${t.usd}|${t.wallet}`, tx: t.sig, at: new Date(t.at).toISOString(), atMs: t.at, side: t.side, usd: t.usd, wallet: t.wallet, prices });
  }
  // the document is newest first; a stable sort by time keeps that order reversed for equal timestamps
  return out.reverse().sort((x, y) => x.atMs - y.atMs);
}
