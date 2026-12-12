import { formatError } from '../../../lib/format';
import type { WalletPath } from './wallet-path';
import { classifyWalletError } from './wallet-error';

export type SignErrorView = { tone: 'muted' | 'error'; key: string; params?: { msg: string } };

/** Что показать после неудачной подписи: null — тишина (отмена), muted — отказ и «статус неизвестен» (pending), error — прочее (`failedKey` с `msg ?? formatError`). */
export function signErrorView(error: unknown, failedKey = 'trade.failed_msg', msg?: string, path: WalletPath = 'mwa'): SignErrorView | null {
  const kind = classifyWalletError(error, path);
  if (kind === 'cancelled') return null;
  if (kind === 'declined') return { tone: 'muted', key: 'trade.declined' };
  if (kind === 'status-unknown') return { tone: 'muted', key: 'sign.pending' }; // A-60/A-63: отправлено, исход неизвестен — не «не удалось»
  return { tone: 'error', key: failedKey, params: { msg: msg ?? formatError(error) } };
}
