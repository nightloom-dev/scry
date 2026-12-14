// Чистая логика экранов тикера (§5.4.2), кошелька (§5.6) и RWA (§5.8).
import type { XrayRwaResponse, XrayTickerResponse, XrayTokenResponse } from '@scry/shared';

import { ellipsify } from '../../../lib/format';

type Clone = XrayTickerResponse['clones'][number];

/** Клоны по ликвидности (§5.4.2 п.5), без ликвидности — в конец; исходный массив не меняем. */
export const sortClones = (clones: Clone[]): Clone[] =>
  [...clones].sort((a, b) => (b.reserveUsd ?? -1) - (a.reserveUsd ?? -1));

/** Кандидаты тикера: канонический токен, затем клоны по ликвидности. */
export const candidatesOf = (r: Pick<XrayTickerResponse, 'canonical' | 'clones'>): Clone[] => [...(r.canonical ? [r.canonical] : []), ...sortClones(r.clones)];

/** Оригинал для «Switch to original»: канонический токен; при неоднозначности (§5.4.2 п.4) переключать нечего. */
export const originalOf = (r: Pick<XrayTickerResponse, 'canonical' | 'ambiguous'>): string | null =>
  r.ambiguous ? null : (r.canonical?.address ?? null);

// ponytail: дублирует конфиг сервера §5.7 (в DTO флага нет); заменить серверным полем, когда оно появится.
/** §5.7: вне часов биржи премия > 2% к агрегированной цене — предупреждение. */
export const PREMIUM_WARN_PCT = 2;
export const premiumWarn = (premiumPct: number | null, marketClosed: boolean) =>
  marketClosed && premiumPct !== null && Math.abs(premiumPct) > PREMIUM_WARN_PCT;

/** Токены RWA по ликвидности топ-пула. */
export const sortRwaTokens = (tokens: XrayRwaResponse['tokens']) =>
  [...tokens].sort((a, b) => (b.topPoolReserveUsd ?? -1) - (a.topPoolReserveUsd ?? -1));

/** Возраст пула для t(): < 48 ч — часы, иначе дни. */
export const ageOf = (hours: number | null) =>
  hours === null ? null : hours < 48 ? { key: 'time.h', n: Math.round(hours) } : { key: 'time.d', n: Math.round(hours / 24) };

/** §4.6 п.4: оригинал для клона; null, если оригинала нет, он неоднозначен или это сам этот токен. */
export const originalFor = (ticker: Pick<XrayTickerResponse, 'canonical' | 'ambiguous'>, mint: string): string | null => {
  const o = originalOf(ticker);
  return o && o !== mint ? o : null;
};

type RwaExtra = Pick<XrayRwaResponse, 'verdict' | 'change24hPct' | 'backing' | 'redeemable' | 'personal' | 'tokens'>;

/** Блоки RWA по ADR-0024 только из пришедших полей: вердикт, 24h, Backing/Redeemable, «You» (по токенам актива), цель Pin/Buy (токен с лучшей ликвидностью). */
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
