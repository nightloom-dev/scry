import { isSolanaError } from '@solana/kit';
import { ApiClientError } from '../../../lib/api/client';
import { apiErrorKey, formatError, isNetworkError } from '../../../lib/format';
import { t } from '../../../lib/i18n';
import type { WalletPath } from './wallet-path';
import { classifyWalletError } from './wallet-error';

export type SignErrorView = { tone: 'muted' | 'error'; key: string; params?: { msg: string } };

// SolanaError from @solana/errors: codecs (8078xxx) and transactions (5663xxx) mean the transaction could not be decoded/built.
const isPrepareError = (e: unknown) => isSolanaError(e) && [8078, 5663].includes(Math.floor(Number(e.context.__code ?? 0) / 1000));

/** i18n key for a signing error text without the raw message: transaction build -> `sign.prepare_failed`, otherwise `sign.failed_generic`. */
export const signErrorKey = (e: unknown) => (isPrepareError(e) ? 'sign.prepare_failed' : 'sign.failed_generic');

/** Text for a failed server-side preparation (before signing): the API text, otherwise `sign.prepare_failed`, since there was no transaction yet. */
export const prepErrorText = (e: unknown) => t(apiErrorKey(e) ?? 'sign.prepare_failed');

/** Log only the error code (no message: it may carry addresses/tokens), as in keep-signatures. */
export function logSignError(e: unknown) {
  const x = e as { name?: unknown; code?: unknown; context?: { __code?: unknown } } | null;
  console.warn('sign failed', x?.name, x?.code, x?.context?.__code);
}

/** Prepare/sign error text without the raw message: an API error gives its localized text, otherwise `signErrorKey`. */
export const signErrorText = (e: unknown) => { const k = apiErrorKey(e); return t(k ?? signErrorKey(e)); };

/** What to show after a failed signing: null means no error or a cancel, muted means a decline or "status unknown" (pending),
 * error means anything else: without `failedKey` a ready key (`signErrorKey` or the API text), with `failedKey` (receipt) the `failedKey` with a readable `msg`. The raw message never reaches the UI. */
export function signErrorView(error: unknown, failedKey?: string, msg?: string, path: WalletPath = 'mwa'): SignErrorView | null {
  if (error == null) return null;
  const kind = classifyWalletError(error, path);
  if (kind === 'cancelled') return null;
  if (kind === 'declined') return { tone: 'muted', key: 'trade.declined' };
  if (kind === 'status-unknown') return { tone: 'muted', key: 'sign.pending' }; // sent, outcome unknown: not "failed"
  if (failedKey) return { tone: 'error', key: failedKey, params: { msg: msg ?? signErrorText(error) } };
  const api = apiErrorKey(error);
  return { tone: 'error', key: api ?? signErrorKey(error) };
}

/** Body of the failed-connect alert. Server and network errors keep their mapped text; anything from the wallet says that nothing was sent, never "transaction failed". */
export const connectErrorText = (e: unknown) => (e instanceof ApiClientError || isNetworkError(e) ? formatError(e) : t('wallet.connect_failed_body'));
