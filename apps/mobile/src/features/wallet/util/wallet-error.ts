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

// MWA после invoke (A-63): запрос подписи мог уйти в кошелёк — исход неизвестен. Строки лежат в `code` (RN: reject(code, e)),
// SolanaMobileWalletAdapterError.code = эта строка (lib/esm/index.native.js:284). Источник — SolanaMobileWalletAdapterModule.kt:
const AFTER_INVOKE_CODES = new Set<unknown>([
  'Timed out waiting for response', // kt:190, CLIENT_TIMEOUT_MS без ответа кошелька
  'EUNSPECIFIED', // kt:196 reject(Throwable) — обрыв сессии; RN PromiseImpl ERROR_DEFAULT_CODE. Тот же код у startSession (kt:159/164/169, ДО отправки) — без метки `sent` по code не различить, берём status-unknown
  'Failed to end session', // kt:216/220; finally в transact (index.native.js:303-305) затирает успешный return
]);

/**
 * cancelled — закрыл выбор кошелька; declined — отказал в подписи (нейтральный текст);
 * too-many (-5) — кошелёк отказал до подписи, можно меньшими батчами; status-unknown — исход неизвестен, повторять покупку нельзя:
 * MWA: NOT_SUBMITTED (-4) и ошибки после invoke (`AFTER_INVOKE_CODES`, A-63); Seeker Connect (A-60): кодов -4/-5 нет — любая ошибка, кроме отмены/отказа. Остальное — error.
 * Метка `sent` на ошибке (keepSignatures, A-63) важнее кода: false — запрос подписи не уходил → error; true — ушёл → status-unknown (кроме -5).
 */
export function classifyWalletError(e: unknown, path: WalletPath = 'mwa'): WalletErrorKind {
  const code = (e as { code?: unknown } | null)?.code;
  if (CANCEL_CODES.has(String(code ?? ''))) return 'cancelled';
  if (DECLINED_CODES.has(code)) return 'declined';
  // `sent` ставит keepSignatures (A-63) и `withSent`: false — ошибка до запроса подписи (на Seeker тоже); true — после (любая неизвестная ошибка). Без метки — по кодам.
  const sent = (e as { sent?: unknown } | null)?.sent;
  if (sent === false) return 'error';
  if (path === 'seeker') return 'status-unknown';
  if (code === -4 || AFTER_INVOKE_CODES.has(code) || (sent === true && code !== -5)) return 'status-unknown';
  return code === -5 ? 'too-many' : 'error';
}

export const isWalletCanceled = (e: unknown) => classifyWalletError(e) === 'cancelled';
export const isTooManyPayloads = (e: unknown) => classifyWalletError(e) === 'too-many';
export const isStatusUnknownFor = (path: WalletPath, e: unknown) => classifyWalletError(e, path) === 'status-unknown';

/** Метка `sent` на ошибке (false — до запроса подписи, true — после); у нерасширяемой ошибки — обёртка с тем же `code`. Единственное место установки метки. */
export function withSent(e: unknown, sent: boolean): unknown {
  if (e && typeof e === 'object' && Object.isExtensible(e)) { (e as { sent?: boolean }).sent = sent; return e; }
  const code = (e as { code?: unknown } | null)?.code;
  return Object.assign(new Error(String((e as { message?: unknown } | null)?.message ?? code ?? e)), { code, sent, cause: e });
}
