import { isSolanaError } from '@solana/kit';
import { apiErrorKey, formatError } from '../../../lib/format';
import type { WalletPath } from './wallet-path';
import { classifyWalletError } from './wallet-error';

export type SignErrorView = { tone: 'muted' | 'error'; key: string; params?: { msg: string } };

// SolanaError из @solana/errors: codecs (8078xxx) и transactions (5663xxx) — не удалось декодировать/собрать транзакцию.
const isPrepareError = (e: unknown) => isSolanaError(e) && [8078, 5663].includes(Math.floor(Number(e.context.__code ?? 0) / 1000));

/** Ключ i18n текста ошибки подписи без сырого message: сборка транзакции -> `sign.prepare_failed`, иначе `sign.failed_generic`. */
export const signErrorKey = (e: unknown) => (isPrepareError(e) ? 'sign.prepare_failed' : 'sign.failed_generic');

/** Что показать после неудачной подписи: null — тишина (отмена), muted — отказ и «статус неизвестен» (pending), error — прочее (`failedKey` с `msg ?? formatError`). */
export function signErrorView(error: unknown, failedKey = 'trade.failed_msg', msg?: string, path: WalletPath = 'mwa'): SignErrorView | null {
  const kind = classifyWalletError(error, path);
  if (kind === 'cancelled') return null;
  if (kind === 'declined') return { tone: 'muted', key: 'trade.declined' };
  if (kind === 'status-unknown') return { tone: 'muted', key: 'sign.pending' }; // A-60/A-63: отправлено, исход неизвестен — не «не удалось»
  // Сырой message — только в лог. Текст API (apiErrorKey) уже локализован, его оставляем.
  if (msg === undefined && !apiErrorKey(error)) {
    console.warn('sign failed', error);
    return { tone: 'error', key: signErrorKey(error) };
  }
  return { tone: 'error', key: failedKey, params: { msg: msg ?? formatError(error) } };
}
