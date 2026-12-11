// Чистая логика экранов тикера (§5.4.2), кошелька (§5.6) и RWA (§5.8).
import type { XrayRwaResponse, XrayTickerResponse } from '@scry/shared';

type Clone = XrayTickerResponse['clones'][number];

/** Клоны по ликвидности (§5.4.2 п.5), без ликвидности — в конец; исходный массив не меняем. */
export const sortClones = (clones: Clone[]): Clone[] =>
  [...clones].sort((a, b) => (b.reserveUsd ?? -1) - (a.reserveUsd ?? -1));

/** Оригинал для «Switch to original»: канонический токен; при неоднозначности (§5.4.2 п.4) переключать нечего. */
export const originalOf = (r: Pick<XrayTickerResponse, 'canonical' | 'ambiguous'>): string | null =>
  r.ambiguous ? null : (r.canonical?.address ?? null);

/** §5.7: вне часов биржи премия > 2% к агрегированной цене — предупреждение. */
export const PREMIUM_WARN_PCT = 2;
export const premiumWarn = (premiumPct: number | null, marketClosed: boolean) =>
  marketClosed && premiumPct !== null && Math.abs(premiumPct) > PREMIUM_WARN_PCT;

/** Токены RWA по ликвидности топ-пула. */
export const sortRwaTokens = (tokens: XrayRwaResponse['tokens']) =>
  [...tokens].sort((a, b) => (b.topPoolReserveUsd ?? -1) - (a.topPoolReserveUsd ?? -1));

/** Возраст пула: < 48 ч — часы, иначе дни. */
export const formatAge = (hours: number | null) =>
  hours === null ? '-' : hours < 48 ? `${Math.round(hours)}h` : `${Math.round(hours / 24)}d`;
