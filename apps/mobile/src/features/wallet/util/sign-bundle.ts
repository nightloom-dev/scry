// Общая логика подписи bundle сервера (Trade, Escape Hatch): батчи, коды ошибок MWA, пары подпись/транзакция.
import type { TxBundle, TxConfirmResponse } from '@scry/shared';
import type { WalletPath } from './wallet-path';
import { isStatusUnknownFor } from './wallet-error';

/** Разбить на батчи не больше `max` (§4.7: max_transactions_per_request). */
export function planBatches<T>(items: T[], max: number): T[][] {
  const n = Math.max(1, Math.floor(max));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}

/** Для txConfirm: подписи — префикс bundle по индексу (меньше транзакций — частичный успех). */
export function pairSignatures(bundle: TxBundle, sigs: string[]) {
  if (sigs.length > bundle.transactions.length) throw new Error('too many signatures');
  return sigs.map((signature, i) => ({ purpose: bundle.transactions[i].purpose, refId: bundle.transactions[i].refId, signature }));
}

export type Confirm = 'confirmed' | 'failed' | 'unknown';
type Outcome = { unknown: boolean; partial: boolean; confirms: Confirm[] };

type ConfirmFn = (p: ReturnType<typeof pairSignatures>[number]) => Promise<Pick<ReturnType<typeof TxConfirmResponse.parse>, 'status'>>;

/** txConfirm только для известных подписей (префикс bundle); без подписей — без вызовов. Сбой/неясный ответ = 'unknown', не 'failed'. */
export async function confirmKnown(bundle: TxBundle, sigs: string[], confirm: ConfirmFn): Promise<Confirm[]> {
  const rs = await Promise.allSettled(pairSignatures(bundle, sigs).map(confirm));
  return rs.map((r) => (r.status === 'fulfilled' && (r.value.status === 'confirmed' || r.value.status === 'failed') ? r.value.status : 'unknown'));
}

/**
 * Итог после signAndSend: `error` — что бросил кошелёк (undefined = без ошибки), `sigs` — полученные подписи.
 * «Статус неизвестен» не прячет известные подписи: подтверждаем префикс. Отказ без подписей — бросаем. Повторов нет.
 */
export async function settleSign(path: WalletPath, bundle: TxBundle, sigs: string[], error: unknown, confirm: ConfirmFn) {
  const unknown = error !== undefined && isStatusUnknownFor(path, error);
  if (error !== undefined && !unknown && !sigs.length) throw error;
  const confirms = await confirmKnown(bundle, sigs, confirm);
  return {
    signatures: sigs,
    confirms,
    partial: !unknown && sigs.length < bundle.transactions.length,
    unknown,
    walletError: error !== undefined && !unknown ? error : undefined,
  };
}

/** Итог подписи -> ключ строки `<prefix>.partial|pending|failed|done` (Trade: `trade`, Escape Hatch: `guard`). */
export function outcomeKey(r: Outcome, prefix: string) {
  if (r.confirms.includes('failed')) return `${prefix}.failed`; // известный провал важнее неизвестного
  if (r.unknown) return `${prefix}.pending`;
  if (r.partial) return `${prefix}.partial`;
  return `${prefix}.${r.confirms.includes('unknown') ? 'pending' : 'done'}`;
}
