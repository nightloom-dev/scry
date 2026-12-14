import { isSolanaError } from '@solana/kit';
import { ApiClientError } from '../../../lib/api/client';
import { apiErrorKey, formatError, isNetworkError } from '../../../lib/format';
import { t } from '../../../lib/i18n';
import type { WalletPath } from './wallet-path';
import { classifyWalletError } from './wallet-error';

export type SignErrorView = { tone: 'muted' | 'error'; key: string; params?: { msg: string } };

// SolanaError из @solana/errors: codecs (8078xxx) и transactions (5663xxx) — не удалось декодировать/собрать транзакцию.
const isPrepareError = (e: unknown) => isSolanaError(e) && [8078, 5663].includes(Math.floor(Number(e.context.__code ?? 0) / 1000));

/** Ключ i18n текста ошибки подписи без сырого message: сборка транзакции -> `sign.prepare_failed`, иначе `sign.failed_generic`. */
export const signErrorKey = (e: unknown) => (isPrepareError(e) ? 'sign.prepare_failed' : 'sign.failed_generic');

/** Текст сбоя серверной подготовки (до подписи): текст API, иначе `sign.prepare_failed` — транзакции ещё не было. */
export const prepErrorText = (e: unknown) => t(apiErrorKey(e) ?? 'sign.prepare_failed');

/** Только код ошибки в лог (без message: адреса/токены), как в keep-signatures. */
export function logSignError(e: unknown) {
  const x = e as { name?: unknown; code?: unknown; context?: { __code?: unknown } } | null;
  console.warn('sign failed', x?.name, x?.code, x?.context?.__code);
}

/** Текст ошибки подготовки/подписи без сырого message: ошибка API — её локализованный текст, иначе `signErrorKey`. */
export const signErrorText = (e: unknown) => { const k = apiErrorKey(e); return t(k ?? signErrorKey(e)); };

/** Что показать после неудачной подписи: null — нет ошибки или отмена, muted — отказ и «статус неизвестен» (pending),
 * error — прочее: без `failedKey` — готовый ключ (`signErrorKey` или текст API), с `failedKey` (receipt) — `failedKey` с понятным `msg`. Сырой message в UI не попадает. */
export function signErrorView(error: unknown, failedKey?: string, msg?: string, path: WalletPath = 'mwa'): SignErrorView | null {
  if (error == null) return null;
  const kind = classifyWalletError(error, path);
  if (kind === 'cancelled') return null;
  if (kind === 'declined') return { tone: 'muted', key: 'trade.declined' };
  if (kind === 'status-unknown') return { tone: 'muted', key: 'sign.pending' }; // A-60/A-63: отправлено, исход неизвестен — не «не удалось»
  if (failedKey) return { tone: 'error', key: failedKey, params: { msg: msg ?? signErrorText(error) } };
  const api = apiErrorKey(error);
  return { tone: 'error', key: api ?? signErrorKey(error) };
}

/** Body of the failed-connect alert. Server and network errors keep their mapped text; anything from the wallet says that nothing was sent, never "transaction failed". */
export const connectErrorText = (e: unknown) => (e instanceof ApiClientError || isNetworkError(e) ? formatError(e) : t('wallet.connect_failed_body'));
