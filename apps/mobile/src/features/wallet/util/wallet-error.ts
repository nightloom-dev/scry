// The one place that classifies wallet errors (money path): MWA (numeric code) and Seeker Connect (string code, ADR-0012).
// Do not add your own `code` checks in cards; use this.
import type { WalletPath } from './wallet-path';

export type WalletErrorKind = 'cancelled' | 'declined' | 'status-unknown' | 'too-many' | 'error';

// The user closed the wallet picker (not an error): MWA uses strings, Seeker Connect uses 'cancelled' / 'authorization-declined'.
const CANCEL_CODES = new Set([
  'ERROR_ASSOCIATION_CANCELLED',
  // MWA 3.0.2 (native handleError) puts the text in code.
  'Session not established: Local association cancelled by user',
  'cancelled',
  'authorization-declined',
]);

// SolanaMobileWalletAdapterProtocolError.code is a number (not an ERROR_* string): AUTHORIZATION_FAILED -1, NOT_SIGNED -3, NOT_SUBMITTED -4, TOO_MANY_PAYLOADS -5.
const DECLINED_CODES = new Set<unknown>([-3, -1, 'request-declined']); // 'request-declined' — Seeker Connect

// MWA after invoke: the signing request may have reached the wallet, so the outcome is unknown. The strings are in `code` (RN: reject(code, e)),
// SolanaMobileWalletAdapterError.code is this string (lib/esm/index.native.js:284). Source: SolanaMobileWalletAdapterModule.kt:
const AFTER_INVOKE_CODES = new Set<unknown>([
  'Timed out waiting for response', // kt:190, CLIENT_TIMEOUT_MS with no wallet response
  'EUNSPECIFIED', // kt:196 reject(Throwable): session dropped; RN PromiseImpl ERROR_DEFAULT_CODE. startSession (kt:159/164/169, BEFORE sending) uses the same code, so without the `sent` tag the code cannot tell them apart; treat as status-unknown
  'Failed to end session', // kt:216/220; the finally in transact (index.native.js:303-305) overwrites a successful return
]);

/**
 * cancelled: closed the wallet picker; declined: refused to sign (neutral text);
 * too-many (-5): the wallet refused before signing, smaller batches may work; status-unknown: outcome unknown, the purchase must not be retried:
 * MWA: NOT_SUBMITTED (-4) and errors after invoke (`AFTER_INVOKE_CODES`); Seeker Connect has no -4/-5 codes: any error except cancel/decline. Everything else is error.
 * The `sent` tag on the error (keepSignatures) beats the code: false means the signing request never went out -> error; true means it did -> status-unknown (except -5).
 */
export function classifyWalletError(e: unknown, path: WalletPath = 'mwa'): WalletErrorKind {
  const code = (e as { code?: unknown } | null)?.code;
  if (CANCEL_CODES.has(String(code ?? ''))) return 'cancelled';
  if (DECLINED_CODES.has(code)) return 'declined';
  // `sent` is set by keepSignatures and `withSent`: false is an error before the signing request (on Seeker too); true is after it (any unknown error). Without the tag, go by code.
  const sent = (e as { sent?: unknown } | null)?.sent;
  if (sent === false) return 'error';
  if (path === 'seeker') return 'status-unknown';
  if (code === -4 || AFTER_INVOKE_CODES.has(code) || (sent === true && code !== -5)) return 'status-unknown';
  return code === -5 ? 'too-many' : 'error';
}

export const isWalletCanceled = (e: unknown) => classifyWalletError(e) === 'cancelled';
export const isTooManyPayloads = (e: unknown) => classifyWalletError(e) === 'too-many';
export const isStatusUnknownFor = (path: WalletPath, e: unknown) => classifyWalletError(e, path) === 'status-unknown';

/** The `sent` tag on an error (false: before the signing request, true: after); for a non-extensible error, a wrapper with the same `code`. The only place that sets the tag. */
export function withSent(e: unknown, sent: boolean): unknown {
  if (e && typeof e === 'object' && Object.isExtensible(e)) { (e as { sent?: boolean }).sent = sent; return e; }
  const code = (e as { code?: unknown } | null)?.code;
  return Object.assign(new Error(String((e as { message?: unknown } | null)?.message ?? code ?? e)), { code, sent, cause: e });
}
