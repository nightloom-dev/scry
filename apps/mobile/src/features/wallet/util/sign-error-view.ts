import { formatError } from './format-error';
import { classifyWalletError } from './wallet-error';

export type SignErrorView = { tone: 'muted' | 'error'; key: string; params?: { msg: string } };

/** Что показать после неудачной подписи: null — тишина (отмена), muted — отказ, error — прочее (`failedKey` с `msg ?? formatError`). */
export function signErrorView(error: unknown, failedKey = 'trade.failed_msg', msg?: string): SignErrorView | null {
  const kind = classifyWalletError(error);
  if (kind === 'cancelled') return null;
  if (kind === 'declined') return { tone: 'muted', key: 'trade.declined' };
  return { tone: 'error', key: failedKey, params: { msg: msg ?? formatError(error) } };
}
