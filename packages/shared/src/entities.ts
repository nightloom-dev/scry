// On-device entity extraction. The grammar is shared with Kotlin; parity is enforced through
// test-vectors/entities.json. Chat text never leaves the device: only EntityInput goes out.
import type { EntityInput } from './api/index';

export type ExtractedEntity = { start: number; end: number } & (
  | { kind: 'address'; value: string; ocrVariants?: string[] }
  | { kind: 'truncated'; prefix: string; suffix: string }
  | { kind: 'ticker'; symbol: string; dollar: boolean }
  | { kind: 'link'; url: string }
  // Only a hint for Post-Time Alignment; EntityInput does not carry it.
  | { kind: 'post_time'; value: string }
);

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const B58_RE = '[1-9A-HJ-NP-Za-km-z]';
const NO_ALNUM_BEFORE = '(?<![A-Za-z0-9])';
const NO_ALNUM_AFTER = '(?![A-Za-z0-9])';

/** Base58 decodes to exactly 32 bytes (leading «1» = zero bytes). */
export function isBase58Pubkey(s: string): boolean {
  if (s.length < 32 || s.length > 44) return false;
  const bytes: number[] = []; // little-endian
  for (const ch of s) {
    let carry = B58.indexOf(ch);
    if (carry < 0) return false;
    for (let i = 0; i < bytes.length; i++) {
      carry += (bytes[i] as number) * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let zeros = 0;
  while (zeros < s.length && s[zeros] === '1') zeros++;
  return zeros + bytes.length === 32;
}

const CONFUSABLE: Record<string, string> = { '0': 'oD', O: 'oDQ', I: '1iLj', l: '1iL' };
const MAX_VARIANTS = 64;
const MAX_SUBST = 3;

/**
 * Variants of a 32–44 character string that does not decode to 32 base58 bytes: substitutions from the
 * confusion table, at most 3 substitutions, at most 64 valid variants. The characters `0 O I l` are outside
 * base58, so only a variant that replaces ALL confusable positions is valid (at most 3 of them, else []).
 * Order: the first position is the outer loop, characters in table order. A valid string or a
 * non-candidate gives [].
 */
export function ocrVariants(s: string): string[] {
  if (s.length < 32 || s.length > 44 || isBase58Pubkey(s)) return [];
  const pos = [...s].flatMap((c, i) => (CONFUSABLE[c] ? [i] : []));
  if (!pos.length || pos.length > MAX_SUBST) return [];
  let cur = [s];
  for (const i of pos) cur = cur.flatMap((v) => [...(CONFUSABLE[s[i] as string] as string)].map((r) => v.slice(0, i) + r + v.slice(i + 1)));
  return cur.filter(isBase58Pubkey).slice(0, MAX_VARIANTS);
}

const HOSTS =
  'geckoterminal\\.com|coingecko\\.com|dexscreener\\.com|birdeye\\.so|solscan\\.io|explorer\\.solana\\.com|pump\\.fun|meteora\\.ag|raydium\\.io|jup\\.ag|dial\\.to';
// 1: solana:/solana-action:; 2: scheme; 3: host; 4: path/query.
const LINK_RE = new RegExp(
  `((?<![\\w.-])solana(?:-action)?:[^\\s]+)|(?<![\\w@.-])(https?://)?((?:[a-z0-9-]+\\.)*(?:${HOSTS}))(?![\\w-]|\\.\\w)([/?#][^\\s]*)?`,
  'gi',
);
const TRAIL = /[.,;:!?)\]}'"»…]+$/;
const TRUNC_RE = new RegExp(
  `${NO_ALNUM_BEFORE}(${B58_RE}{3,8})(…|\\.{2,3}|\\*{2,})(${B58_RE}{3,8})${NO_ALNUM_AFTER}`,
  'g',
);
const CAND_RE = new RegExp(`${NO_ALNUM_BEFORE}[A-Za-z0-9]{32,44}${NO_ALNUM_AFTER}`, 'g');
const TICKER_RE = /(?<![\w$])\$([A-Za-z][A-Za-z0-9]{1,14})(?![A-Za-z0-9_])/g;
const TIME_RES = [
  /(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?![\d:])/g,
  /(?<![\p{L}\p{N}])\d+\s?(?:m|min|h|hr|d)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:вчера|yesterday)(?![\p{L}\p{N}])/giu,
];

const blank = (s: string, a: number, b: number) => s.slice(0, a) + ' '.repeat(b - a) + s.slice(b);

/** Ticker from a link: coingecko /coins/<slug>, query symbol=/ticker=. */
function linkTickerHints(url: string): string[] {
  const hints: string[] = [];
  const slug = /\/coins\/([A-Za-z][A-Za-z0-9]{1,14})(?=[/?#]|$)/.exec(url)?.[1];
  if (slug && /coingecko\.com/i.test(url)) hints.push(slug);
  for (const m of url.matchAll(/[?&](?:symbol|ticker)=([A-Za-z][A-Za-z0-9]{1,14})(?![A-Za-z0-9])/gi))
    hints.push(m[1] as string);
  return hints;
}

export function extractEntities(text: string): ExtractedEntity[] {
  const out: ExtractedEntity[] = [];
  let rest = text; // consumed fragments are blanked with spaces so positions stay valid
  const hints = new Set<string>();

  for (const m of text.matchAll(LINK_RE)) {
    if (m[1] && !m[1].startsWith('solana')) continue; // schemes are lowercase only
    const raw = m[0].replace(TRAIL, '');
    // Without a scheme a link counts only with a path: a bare «pump.fun» in text is not a link.
    if (!m[1] && !m[2] && raw.length <= (m[3] as string).length) continue;
    const url = m[1] || m[2] ? raw : `https://${raw}`;
    out.push({ kind: 'link', url, start: m.index, end: m.index + raw.length });
    for (const h of linkTickerHints(url)) hints.add(h.toLowerCase());
    rest = blank(rest, m.index, m.index + raw.length);
  }

  for (const m of rest.matchAll(CAND_RE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (isBase58Pubkey(m[0])) out.push({ kind: 'address', value: m[0], start, end });
    else if (/\d/.test(m[0])) {
      // OCR candidate: requiring at least one digit rules out long words.
      const v = ocrVariants(m[0]);
      if (v.length) out.push({ kind: 'address', value: m[0], ocrVariants: v, start, end });
    } else continue;
    rest = blank(rest, start, end);
  }

  for (const m of rest.matchAll(TRUNC_RE)) {
    // Prose like «wait...what» is rejected: a digit or an uppercase letter is required.
    if (!/[0-9A-Z]/.test((m[1] as string) + (m[3] as string))) continue;
    const end = m.index + m[0].length;
    out.push({ kind: 'truncated', prefix: m[1] as string, suffix: m[3] as string, start: m.index, end });
    rest = blank(rest, m.index, end);
  }

  const seen = new Set<string>();
  for (const m of rest.matchAll(TICKER_RE)) {
    const symbol = m[1] as string;
    if (seen.has(symbol.toLowerCase())) continue;
    seen.add(symbol.toLowerCase());
    const end = m.index + m[0].length;
    out.push({ kind: 'ticker', symbol, dollar: true, start: m.index, end });
    rest = blank(rest, m.index, end);
  }
  // Without «$», only a word matching a ticker from a link in the same text.
  for (const h of hints) {
    if (seen.has(h)) continue;
    const m = new RegExp(`(?<![A-Za-z0-9_$])${h}(?![A-Za-z0-9_])`, 'i').exec(rest);
    if (m) {
      seen.add(h);
      out.push({ kind: 'ticker', symbol: m[0], dollar: false, start: m.index, end: m.index + m[0].length });
    }
  }

  rest = rest.replace(/\$\d[\w.,]*/g, (m) => ' '.repeat(m.length)); // amounts like «$5m» are not times
  for (const re of TIME_RES)
    for (const m of rest.matchAll(re))
      out.push({ kind: 'post_time', value: m[0], start: m.index, end: m.index + m[0].length });

  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Entities to wire format. The time is not sent; for an OCR candidate value is the first variant and the rest come from ocrVariants. */
export function toEntityInputs(entities: ExtractedEntity[]): EntityInput[] {
  const res: EntityInput[] = [];
  for (const e of entities) {
    if (e.kind === 'address') {
      const [first, ...more] = e.ocrVariants ?? [e.value];
      res.push({ kind: 'address', value: first as string, ...(more.length ? { ocrVariants: more } : {}) });
    } else if (e.kind === 'truncated') res.push({ kind: 'truncated', prefix: e.prefix, suffix: e.suffix });
    else if (e.kind === 'ticker') res.push({ kind: 'ticker', symbol: e.symbol });
    else if (e.kind === 'link') res.push({ kind: 'link', url: e.url });
  }
  return res;
}
