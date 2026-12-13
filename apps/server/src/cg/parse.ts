// Defensive readers of CoinGecko on-chain documents, shared by resolve and Discover. An unexpected shape yields fewer rows, never a throw.
import { logoOf, num, str, txt } from '../xray/token.js';

type Json = Record<string, unknown>;
export const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {});
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** `solana_<address>` resource id -> address. */
export const bare = (id?: string | null): string | undefined => id?.replace(/^solana_/, '');

export interface Tok { address: string; symbol: string | null; name: string | null; logoUrl: string | null; reserveUsd: number | null }

/** Tokens of a document's `included` list, keyed by address. */
export function includedTokens(doc: unknown): Map<string, Tok> {
  const m = new Map<string, Tok>();
  for (const t of arr(obj(doc).included)) {
    const o = obj(t);
    if (o.type !== 'token') continue;
    const a = obj(o.attributes);
    const addr = str(a.address) ?? bare(str(o.id));
    if (addr) m.set(addr, { address: addr, symbol: txt(a.symbol), name: txt(a.name), logoUrl: logoOf(a.image_url), reserveUsd: null });
  }
  return m;
}

export interface MultiRow extends Tok { priceUsd: number | null }
/** `tokens/multi` `{data:[{attributes:{address,name,symbol,image_url,price_usd,total_reserve_in_usd}}]}`; rows whose address fails `valid` are dropped. */
export function parseMulti(doc: unknown, valid: (a: string) => boolean): MultiRow[] {
  const rows: MultiRow[] = [];
  for (const t of arr(obj(doc).data)) {
    const a = obj(obj(t).attributes);
    const address = str(a.address);
    if (address && valid(address)) rows.push({ address, symbol: txt(a.symbol), name: txt(a.name), logoUrl: logoOf(a.image_url), reserveUsd: num(a.total_reserve_in_usd), priceUsd: num(a.price_usd) });
  }
  return rows;
}

export interface PoolRow extends Tok { pool: string | null; dex: string | null; priceUsd: number | null; change24hPct: number | null }
/**
 * `{data:[pool…], included:[token…]}` of megafilter and trending lists: one row per pool, its `side` token resolved (rows without a valid address are dropped).
 * `quote` reads the quote token and its USD price; the pool's 24 h change belongs to the base token, so it is null there.
 */
export function parsePools(doc: unknown, valid: (a: string) => boolean, side: 'base' | 'quote' = 'base'): PoolRow[] {
  const tokens = includedTokens(doc);
  const rows: PoolRow[] = [];
  for (const p of arr(obj(doc).data)) {
    const o = obj(p);
    const a = obj(o.attributes);
    const rel = obj(o.relationships);
    const base = bare(str(obj(obj(rel[`${side}_token`]).data).id));
    const t = (base && tokens.get(base)) || undefined;
    const address = t?.address ?? base;
    if (!address || !valid(address)) continue;
    const poolAddr = [str(a.address), bare(str(o.id))].find((x): x is string => !!x && valid(x)) ?? null;
    rows.push({
      address, symbol: t?.symbol ?? txt(a.name)?.split(' / ')[side === 'quote' ? 1 : 0] ?? null, name: t?.name ?? null, logoUrl: t?.logoUrl ?? null,
      pool: poolAddr, dex: str(obj(obj(rel.dex).data).id) ?? null, reserveUsd: num(a.reserve_in_usd),
      priceUsd: num(a[`${side}_token_price_usd`]), change24hPct: side === 'base' ? num(obj(a.price_change_percentage).h24) : null,
    });
  }
  return rows;
}
