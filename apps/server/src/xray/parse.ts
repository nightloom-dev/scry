// Defensive readers for CoinGecko JSON. Nothing here throws: a wrong shape is `null`, the caller decides (skip + partial).
import { Address, IsoTime } from '@scry/shared';

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
export const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** `str` for a name or symbol that comes from CoinGecko: HTML entities ("S&amp;P500") are decoded once into plain text (one pass, so `&amp;amp;` gives `&amp;`). */
export const txt = (v: unknown): string | null => {
  const s = str(v);
  return s && s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (m, e: string) => {
    const cp = e[0] === '#' ? (e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : NaN;
    return e[0] === '#' ? (cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : m) : (ENTITIES[e.toLowerCase()] ?? m);
  });
};
export const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || typeof v === 'boolean' || !Number.isFinite(Number(v)) ? null : Number(v));
/** Logo URLs: GeckoTerminal sends `missing.png` for tokens without one; keep only absolute http(s) URLs (logoUrl is z.url()). */
export function logoOf(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  try { return ['http:', 'https:'].includes(new URL(s).protocol) ? s : null; } catch { return null; }
}
/** Documented shape: nullable status string, 'no' = revoked. Active only for 'yes' or an address; anything else is unknown: no fact. */
export const active = (v: unknown) => v === 'yes' || (typeof v === 'string' && Address.safeParse(v).success);
/** Timestamp in ms from ISO string, unix seconds or unix ms. */
export const ms = (v: unknown): number | null => {
  let t: number | null;
  if (typeof v === 'string' && Number.isNaN(Number(v))) { const d = Date.parse(v); t = Number.isNaN(d) ? null : d; } else {
    const n = num(v);
    t = n === null ? null : n > 1e11 ? n : n * 1000;
  }
  return t !== null && Math.abs(t) <= MAX_DATE_MS ? t : null; // out of Date range would throw in toISOString
};
const MAX_DATE_MS = 8.64e15;
export const iso = (t: number) => new Date(t).toISOString();
/** One decimal, the precision of every percentage we put in a text param. */
export const r1 = (n: number) => Math.round(n * 10) / 10;
/** A base58 address from upstream data, or null: nothing else may enter a response or an upstream URL path. */
export const addrOf = (v: unknown): string | null => { const s = str(v); return s && Address.safeParse(s).success ? s : null; };
/** An ISO time string as the response schema wants it, or null. */
export const isoOrNull = (v: unknown): string | null => { const s = str(v); return s && IsoTime.safeParse(s).success ? s : null; };

/** Total supply in decimal-adjusted units (what trade amounts use): `normalized_total_supply`, else `total_supply` / 10^decimals; null when neither is certain. */
export function supplyOf(a: Obj): number | null {
  const n = num(a.normalized_total_supply);
  if (n !== null && n > 0) return n;
  const raw = num(a.total_supply);
  const d = num(a.decimals);
  return raw !== null && raw > 0 && d !== null && Number.isInteger(d) && d >= 0 && d <= 24 ? raw / 10 ** d : null;
}

/** The token address of a JSON:API relationship (`{ data: { id: 'solana_<address>' } }`), or null. */
export const tokenId = (v: unknown): string | null => {
  const id = isObj(v) && isObj(v.data) ? str(v.data.id) : null;
  return id ? id.replace(/^solana_/, '') : null;
};

/** The top pool of a token market document (`included`), read without trusting any shape; `baseAddr`: its base token, null when the document does not name it. */
export function poolOf(doc: unknown): { attrs: Obj; dexId: string | undefined; baseAddr: string | null } | null {
  const inc = isObj(doc) && Array.isArray(doc.included) ? doc.included : [];
  const p = inc.find((i) => isObj(i) && i.type === 'pool');
  if (!isObj(p)) return null;
  const dex = isObj(p.relationships) && isObj(p.relationships.dex) && isObj(p.relationships.dex.data) ? str(p.relationships.dex.data.id) : null;
  return { attrs: isObj(p.attributes) ? p.attributes : {}, dexId: dex ?? undefined, baseAddr: isObj(p.relationships) ? addrOf(tokenId(p.relationships.base_token)) : null };
}

/**
 * The token is the quote side of its top pool (USDC, wSOL in another token's pool): the pool's buys, sells and first trades are the base
 * token's, so the rules that read them do not describe this token. False when the document does not name the base token.
 */
export const isQuoteSide = (pool: { baseAddr: string | null } | null, mint: string): boolean => !!pool?.baseAddr && pool.baseAddr !== mint;

/** `doc.data.attributes` of a JSON:API document, or null when the document is not shaped like one. */
export const attrsOf = (doc: unknown): Obj | null => {
  const a = isObj(doc) && isObj(doc.data) ? doc.data.attributes : undefined;
  return isObj(a) ? a : null;
};

/** Items of a list found at the first of `paths` (dot paths into `doc`); JSON:API items are unwrapped to their attributes. */
export function rowsAt(doc: unknown, ...paths: string[]): Obj[] | null {
  for (const p of paths) {
    let cur: unknown = doc;
    for (const k of p === '' ? [] : p.split('.')) cur = isObj(cur) ? cur[k] : undefined;
    if (Array.isArray(cur)) return cur.filter(isObj).map((i) => (isObj(i.attributes) ? { id: i.id, ...i.attributes } : i));
  }
  return null;
}

/** `{ data: { attributes: { <name>: { <address>: value } } } }` as used by the simple price endpoint. */
export const byAddress = (doc: unknown, name: string, a: string): number | null => {
  const m = attrsOf(doc)?.[name];
  return isObj(m) ? num(m[a]) : null;
};
