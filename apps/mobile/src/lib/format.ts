// Общее форматирование цен и сумм (X-Ray, инцидент, History).
import { ApiClientError } from './api/client'
import { fmt, formatUsd } from './usd'
import { en } from './i18n/en'
import { lang, t } from './i18n'

/** Цена токена: < 1 — 4 значащие цифры (0.00042 -> $0.00042), >= 1 — 2 знака после запятой. */
export const formatPrice = (n: number | null) =>
  n === null ? '-' : `$${fmt(n, n < 1 ? { maximumSignificantDigits: 4 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export { formatUsd };
/** Проценты со знаком: 0.39 -> +0.39%, -1 -> −1% (U+2212, как в formatUsd). */
export const formatPct = (n: number) => `${n > 0 ? '+' : n < 0 ? '\u2212' : ''}${Math.abs(n)}%`;
/** Количества: до 4 знаков после запятой. */
export const formatNum = (n: number) => fmt(n, { maximumFractionDigits: 4 });
/** Сокращение адреса/минта: 4 знака, U+2026, 4 знака (`AbCd…WxYz`). Единый формат: «...» в Geist Mono сливается в «. .». */
export const ELLIPSIS = '\u2026';
export function ellipsify(value: string) {
  return value.length > 8 ? `${value.slice(0, 4)}${ELLIPSIS}${value.slice(-4)}` : value;
}

/** Ключ `error.<код сервера>` для ApiClientError, если он есть в словаре, иначе null. */
export const apiErrorKey = (e: unknown) => (e instanceof ApiClientError && `error.${e.code}` in en ? `error.${e.code}` : null);

/** «Try again in N min», больше часа — «N h»: по оставшимся секундам лимита. */
export function retryInText(sec: number) {
  const min = Math.ceil(sec / 60)
  return min > 60 ? t('error.rate_limited_in_h', { h: String(Math.ceil(min / 60)) }) : t('error.rate_limited_in', { min: String(min) })
}

/** A failed fetch: no response from the server at all. */
export const isNetworkError = (e: unknown) => e instanceof TypeError && /network request failed|failed to fetch/i.test(e.message)

/** Текст ошибки (API, кошелёк) для показа пользователю. */
export function formatError(error: unknown) {
  const key = apiErrorKey(error)
  if (key === 'error.rate_limited' && error instanceof ApiClientError && error.retryAfterSec) {
    return retryInText(error.retryAfterSec)
  }
  if (key) {
    return t(key)
  }
  // Server text is for logs, not for people: unmapped codes get a generic line.
  if (error instanceof ApiClientError) {
    return t('error.server')
  }
  if (isNetworkError(error)) {
    return t('error.network')
  }
  if (error instanceof Error) {
    return error.message
  }
  if (error && typeof error === 'object' && 'message' in error) {
    return String(error.message)
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return error
  }
  return t('wallet.unknown_error')
}

/** Время суток по локали, без секунд. */
export const formatHm = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
/** Короткая дата по локали: «Dec 12». */
export const formatShortDate = (d: Date) => d.toLocaleDateString([], { month: 'short', day: 'numeric' });
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** Время суток в UTC: `14:02:11` или с десятыми `14:02:11.6` (лента инцидента, квитанция). */
export function formatUtcClock(iso: string, tenths = false) {
  const d = new Date(iso);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}${tenths ? `.${Math.floor(d.getUTCMilliseconds() / 100)}` : ''}`;
}
/** Дата в UTC: `12 Dec` / `12 Dec 2026` (ru: `12 дек.` / `12 дек. 2026`; суффикс «г.» отбрасываем). */
export function formatUtcDate(iso: string, year = false, locale = lang === 'ru' ? 'ru-RU' : 'en-GB') {
  const parts = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }).formatToParts(new Date(iso));
  return parts.filter((p) => ['day', 'month', 'year'].includes(p.type)).map((p) => p.value).join(' ');
}
