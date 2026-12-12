// Единая классификация ошибок кошелька (деньги): MWA (числовые code) и Seeker Connect (строковые code, ADR-0012, A-60).
// Свои проверки `code` в карточках не заводить — только отсюда.
import type { WalletPath } from './wallet-path';

export type WalletErrorKind = 'cancelled' | 'declined' | 'status-unknown' | 'too-many' | 'error';

// Пользователь закрыл выбор кошелька (не ошибка): MWA — строки, Seeker Connect — 'cancelled' / 'authorization-declined'.
const CANCEL_CODES = new Set([
  'ERROR_ASSOCIATION_CANCELLED',
  // MWA 3.0.2 (native handleError) кладёт текст в code.
  'Session not established: Local association cancelled by user',
  'cancelled',
  'authorization-declined',
]);

// SolanaMobileWalletAdapterProtocolError.code — число (не строка ERROR_*): AUTHORIZATION_FAILED -1, NOT_SIGNED -3, NOT_SUBMITTED -4, TOO_MANY_PAYLOADS -5.
const DECLINED_CODES = new Set<unknown>([-3, -1, 'request-declined']); // 'request-declined' — Seeker Connect

/**
 * cancelled — закрыл выбор кошелька; declined — отказал в подписи (нейтральный текст);
 * too-many (-5) — кошелёк отказал до подписи, можно меньшими батчами; status-unknown — исход неизвестен, повторять покупку нельзя:
 * MWA только NOT_SUBMITTED (-4); Seeker Connect (A-60): кодов -4/-5 нет — любая ошибка, кроме отмены/отказа. Остальное — error.
 */
export function classifyWalletError(e: unknown, path: WalletPath = 'mwa'): WalletErrorKind {
  const code = (e as { code?: unknown } | null)?.code;
  if (CANCEL_CODES.has(String(code ?? ''))) return 'cancelled';
  if (DECLINED_CODES.has(code)) return 'declined';
  if (path === 'seeker') return 'status-unknown';
  if (code === -4) return 'status-unknown';
  return code === -5 ? 'too-many' : 'error';
}

export const isWalletCanceled = (e: unknown) => classifyWalletError(e) === 'cancelled';
export const isSignDeclined = (e: unknown) => classifyWalletError(e) === 'declined';
export const isStatusUnknown = (e: unknown) => classifyWalletError(e) === 'status-unknown';
export const isTooManyPayloads = (e: unknown) => classifyWalletError(e) === 'too-many';
export const isStatusUnknownFor = (path: WalletPath, e: unknown) => classifyWalletError(e, path) === 'status-unknown';

/** Ошибка, которую показываем пользователю (не отмена и не отказ). */
export const isWalletFailure = (e: unknown) => {
  const k = classifyWalletError(e);
  return k !== 'cancelled' && k !== 'declined';
};
