// Shared formatting of prices and amounts (X-Ray, incident, History).
import { ApiClientError, TIMEOUT_MESSAGE } from './api/client'
import { fmt, formatUsd } from './usd'
import { en } from './i18n/en'
import { t } from './i18n'

/** Token price: below 1, 4 significant digits (0.00042 -> $0.00042); 1 and above, 2 decimals. */
export const formatPrice = (n: number | null) =>
  n === null ? '-' : `$${fmt(n, n < 1 ? { maximumSignificantDigits: 4 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export { formatUsd };
/** Signed percent, at most 2 decimals: 0.39 -> +0.39%, -4.3523 -> −4.35%, -1 -> −1% (U+2212, as in formatUsd). */
export function formatPct(n: number) {
  const abs = Math.round(Math.abs(n) * 100) / 100;
  return `${abs === 0 ? '' : n > 0 ? '+' : '\u2212'}${abs}%`;
}
/** Quantities: up to 4 decimals. */
export const formatNum = (n: number) => fmt(n, { maximumFractionDigits: 4 });
/** Shortened address/mint: 4 chars, U+2026, 4 chars (`AbCd…WxYz`). One format: "..." in Geist Mono merges into ". .". */
export const ELLIPSIS = '\u2026';
export function ellipsify(value: string) {
  return value.length > 8 ? `${value.slice(0, 4)}${ELLIPSIS}${value.slice(-4)}` : value;
}

/** The `error.<server code>` key for an ApiClientError if it exists in the dictionary, otherwise null. */
export const apiErrorKey = (e: unknown) => (e instanceof ApiClientError && `error.${e.code}` in en ? `error.${e.code}` : null);

/** "Try again in N min", over an hour "N h": from the seconds left on the limit. */
export function retryInText(sec: number) {
  const min = Math.ceil(sec / 60)
  return min > 60 ? t('error.rate_limited_in_h', { h: String(Math.ceil(min / 60)) }) : t('error.rate_limited_in', { min: String(min) })
}

/** The client gave up waiting: the same network error, marked so that retries can skip it. */
export const isTimeout = (e: unknown) => e instanceof TypeError && e.message === TIMEOUT_MESSAGE

/** Query `retry` predicate: up to `max` retries, none after a timeout (it would only stretch the wait). */
export const retryUnlessTimeout = (max: number) => (failures: number, e: unknown) => failures < max && !isTimeout(e)

/**
 * A failed fetch: no response from the server at all. The app's fetch is expo/fetch, which rejects with
 * Error "fetch failed: …"; React Native's own fetch and the client timeout reject with TypeError "Network request failed".
 */
export const isNetworkError = (e: unknown) =>
  e instanceof Error && !(e instanceof ApiClientError) && /network request failed|failed to fetch|^fetch failed/i.test(e.message)

/** Error text (API, wallet) to show the user. */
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

/** Time of day in the locale, no seconds. */
export const formatHm = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
/** Short date in the locale: "Dec 12". */
export const formatShortDate = (d: Date) => d.toLocaleDateString([], { month: 'short', day: 'numeric' });
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** UTC time of day: `14:02:11`, or with tenths `14:02:11.6` (incident feed, receipt). */
export function formatUtcClock(iso: string, tenths = false) {
  const d = new Date(iso);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}${tenths ? `.${Math.floor(d.getUTCMilliseconds() / 100)}` : ''}`;
}
/** UTC date: `12 Dec` / `12 Dec 2026` (en-GB by default); the locale supplies the short month, and only the day, month and year parts are kept (separators such as the en-US comma are dropped). */
export function formatUtcDate(iso: string, year = false, locale = 'en-GB') {
  const parts = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }).formatToParts(new Date(iso));
  return parts.filter((p) => ['day', 'month', 'year'].includes(p.type)).map((p) => p.value).join(' ');
}
