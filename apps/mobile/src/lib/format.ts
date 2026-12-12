// Общее форматирование цен и сумм (X-Ray, инцидент, History).
import { t } from './i18n'

const fmt = (n: number, o: Intl.NumberFormatOptions) => n.toLocaleString('en-US', o);
/** Цена токена: < 1 — 4 значащие цифры (0.00042 -> $0.00042), >= 1 — 2 знака после запятой. */
export const formatPrice = (n: number | null) =>
  n === null ? '-' : `$${fmt(n, n < 1 ? { maximumSignificantDigits: 4 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Суммы: 2 знака, минус перед `$`. */
export const formatUsd = (n: number | null, digits = 2) =>
  n === null ? '-' : `${n < 0 ? '\u2212' : ''}$${fmt(Math.abs(n), { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
/** Проценты со знаком: 0.39 -> +0.39%, -1 -> -1%. */
export const formatPct = (n: number) => `${n > 0 ? '+' : ''}${n}%`;
/** Количества: до 4 знаков после запятой. */
export const formatNum = (n: number) => fmt(n, { maximumFractionDigits: 4 });
/** Сокращение адреса/минта: `AbCd...WxYz`. */
export function ellipsify(value: string, length = 6) {
  return value.length > length * 2 ? `${value.slice(0, length)}...${value.slice(-length)}` : value;
}

/** Текст ошибки (API, кошелёк) для показа пользователю. */
export function formatError(error: unknown) {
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
