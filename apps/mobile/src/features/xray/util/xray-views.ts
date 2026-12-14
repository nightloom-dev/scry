// Pure logic for the ticker, wallet and RWA screens.
import type { XrayRwaResponse, XrayTickerResponse, XrayTokenResponse } from '@scry/shared';

import { ellipsify } from '../../../lib/format';

type Clone = XrayTickerResponse['clones'][number];

/** Clones by liquidity, those without liquidity last; the source array is not mutated. */
export const sortClones = (clones: Clone[]): Clone[] =>
  [...clones].sort((a, b) => (b.reserveUsd ?? -1) - (a.reserveUsd ?? -1));

/** Ticker candidates: the canonical token, then clones by liquidity. */
export const candidatesOf = (r: Pick<XrayTickerResponse, 'canonical' | 'clones'>): Clone[] => [...(r.canonical ? [r.canonical] : []), ...sortClones(r.clones)];

/** Original for "Switch to original": the canonical token; if ambiguous, there is nothing to switch to. */
export const originalOf = (r: Pick<XrayTickerResponse, 'canonical' | 'ambiguous'>): string | null =>
  r.ambiguous ? null : (r.canonical?.address ?? null);

// Limitation: duplicates the server config (the DTO has no flag); replace with a server field when one appears.
/** Outside exchange hours, a premium over 2% against the aggregated price is a warning. */
export const PREMIUM_WARN_PCT = 2;
export const premiumWarn = (premiumPct: number | null, marketClosed: boolean) =>
  marketClosed && premiumPct !== null && Math.abs(premiumPct) > PREMIUM_WARN_PCT;

/** RWA tokens by liquidity of the top pool. */
export const sortRwaTokens = (tokens: XrayRwaResponse['tokens']) =>
  [...tokens].sort((a, b) => (b.topPoolReserveUsd ?? -1) - (a.topPoolReserveUsd ?? -1));

/** Pool age for t(): under 48 h in hours, otherwise in days. */
export const ageOf = (hours: number | null) =>
  hours === null ? null : hours < 48 ? { key: 'time.h', n: Math.round(hours) } : { key: 'time.d', n: Math.round(hours / 24) };

/** Original for a clone; null if there is none, it is ambiguous, or this token is the original itself. */
export const originalFor = (ticker: Pick<XrayTickerResponse, 'canonical' | 'ambiguous'>, mint: string): string | null => {
  const o = originalOf(ticker);
  return o && o !== mint ? o : null;
};

type RwaExtra = Pick<XrayRwaResponse, 'verdict' | 'change24hPct' | 'backing' | 'redeemable' | 'personal' | 'tokens'>;

/** RWA blocks only from fields that arrived (ADR-0024: all optional): verdict, 24h, Backing/Redeemable, "You" (by the asset's tokens), Pin/Buy target (the token with the best liquidity). */
export function rwaView(r: RwaExtra) {
  const top = sortRwaTokens(r.tokens)[0];
  const symbolOf = (mint: string) => r.tokens.find((x) => x.mint === mint)?.symbol ?? null;
  return {
    verdict: r.verdict ?? null,
    change24h: r.change24hPct ?? null,
    facts: [
      ...(r.backing ? [{ key: 'backing', label: 'rwa.backing', value: r.backing }] : []),
      ...(r.redeemable ? [{ key: 'redeemable', label: 'rwa.redeemable', value: r.redeemable }] : []),
    ],
    holdings: r.personal ? r.personal.holdings.map((h) => ({ ...h, symbol: symbolOf(h.mint) })) : null,
    target: top ? { mint: top.mint, symbol: top.symbol } : null,
  };
}

type TokenIdent = Pick<XrayTokenResponse['token'], 'symbol' | 'name' | 'mint'>;

/** Title of the token header: `$SYMBOL`, else the name, else the short mint. The server sends an empty symbol for unknown tokens. */
export const tokenTitle = (t: TokenIdent): string => (t.symbol ? `$${t.symbol}` : t.name || ellipsify(t.mint));

/** Subtitle under the title: `name · mint`; just the mint when the name is the title or empty; none when the title is already the mint. */
export const tokenSubtitle = (t: TokenIdent): string | null =>
  t.symbol ? (t.name ? `${t.name} · ${ellipsify(t.mint)}` : ellipsify(t.mint)) : t.name ? ellipsify(t.mint) : null;
