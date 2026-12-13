// Deep-path extras (SPEC 5.5.2): the latest CoinGecko news and insight of a listed coin, and the personal context of a wallet.
// Both are optional: a failure leaves the field empty and never touches the verdict's partial flag.
import type { XrayTokenResponse } from '@scry/shared';
import { ms, rowsAt, str } from './parse.js';
import type { Balance, Pnl } from './wallet.parse.js';

export type Headline = { title: string; url: string | null; source: string | null; postedAtMs: number };
export type Personal = NonNullable<XrayTokenResponse['personal']>;
/** Limits in code points. */
export const NEWS_TITLE_MAX = 140;
export const NEWS_SOURCE_MAX = 60;
// control characters (C0, DEL, C1), bidi controls (LRM, RLM, U+202A-202E, U+2066-2069) and the angle brackets of markup
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF<>]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
/** Third-party text that is hashed into the verdict and shown on a public page: cleaned where it enters. */
export const cleanText = (v: unknown, max: number): string | null => {
  const t = str(v)?.replace(UNSAFE, '').replace(/\s+/g, ' ').trim();
  return t ? Array.from(t).slice(0, max).join('') : null;
};
/** An `https:` link without control, bidi or zero-width characters, quotes, angle brackets, backslashes, spaces or userinfo, with an ASCII host (punycode passes); otherwise null (the fact stays, the link goes). */
export const cleanUrl = (v: unknown): string | null => {
  const u = str(v);
  // eslint-disable-next-line no-control-regex
  if (!u || !/^https:\/\//i.test(u) || u.length > 2000 || /[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF\s"'<>\\`]/.test(u)) return null;
  // the host is read raw: `URL` would turn a non-ASCII one into punycode
  try { const x = new URL(u); return x.protocol === 'https:' && !x.username && !x.password && /^[\x21-\x7E]+$/.test(u.slice(8).split(/[/?#]/)[0]!) ? u : null; } catch { return null; }
};

/** The newest item of a `news` / `insights` document (`title`, `url`, `source_name`, `posted_at`); null when there is none or the shape is unexpected. */
export function parseHeadline(doc: unknown): Headline | null {
  const rows = rowsAt(doc, '', 'data', 'news', 'insights');
  const items = (rows ?? []).flatMap((r) => {
    const title = cleanText(r.title, NEWS_TITLE_MAX);
    const at = ms(r.posted_at);
    return title && at !== null ? [{ title, url: cleanUrl(r.url), source: cleanText(r.source_name, NEWS_SOURCE_MAX), postedAtMs: at }] : [];
  });
  return items.sort((a, b) => b.postedAtMs - a.postedAtMs)[0] ?? null;
}

/**
 * SPEC 4.6 p.3: what the wallet holds of this token. Needs the balances (the holding); the entry price and PnL come from the
 * wallet PnL document and stay null when it is missing. Holding of a token the wallet does not list is 0.
 */
export function personalOf(mint: string, balances: Balance[] | null, pnl: Pnl | null): Personal | null {
  if (!balances) return null;
  const stat = pnl?.tokens.find((t) => t.mint === mint);
  const priced = balances.map((b) => b.valueUsd).filter((v): v is number => v !== null);
  const parts = [stat?.realized ?? null, stat?.unrealized ?? null].filter((v): v is number => v !== null);
  return {
    holdingAmount: balances.find((b) => b.mint === mint)?.amount ?? 0,
    avgEntryUsd: stat?.avgEntryUsd ?? null,
    pnlUsd: parts.length ? parts.reduce((a, v) => a + v, 0) : null,
    portfolioValueUsd: priced.length ? priced.reduce((a, v) => a + v, 0) : null,
  };
}
