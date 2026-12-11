// Чистая логика Guarded Trade §4.8: вердикт цены -> кнопка, батчи подписи, разбор bundle.
import type { ArmParams, TradeQuoteResponse, TxBundle } from '@scry/shared';

type Check = TradeQuoteResponse['check'];

/** Дефолты взвода (§4.9 «от волатильности» — до scry-0ow.13 фиксированные; середина диапазона 15–60). */
export const DEFAULT_ARM: ArmParams = { floorPct: 30, stageB: false, sensitivity: 'normal' };

/** WARN — подтверждение удержанием (§4.8 п.3). */
export const HOLD_MS = 1500;

export const PRESETS = { SOL: [0.1, 0.5, 1], USD: [10, 50, 100] } as const;

export type ButtonMode = 'disabled' | 'hold' | 'press';

/** BLOCK или нет транзакций — неактивна; WARN — удержание; OK — тап. */
export function buttonMode(q: Pick<TradeQuoteResponse, 'check' | 'bundle'> | undefined): ButtonMode {
  if (!q || q.check === 'BLOCK' || !q.bundle) return 'disabled';
  return q.check === 'WARN' ? 'hold' : 'press';
}

/** §11.5: цвет + текст + иконка. */
export const CHECK_VIEW: Record<Check, { labelKey: string; icon: 'checkmark-circle' | 'alert-circle' | 'close-circle'; textClass: string; color: string; bgClass: string }> = {
  OK: { labelKey: 'trade.check.OK', icon: 'checkmark-circle', textClass: 'text-green-700 dark:text-green-400', color: '#15803d', bgClass: 'bg-green-100 dark:bg-green-950' },
  WARN: { labelKey: 'trade.check.WARN', icon: 'alert-circle', textClass: 'text-red-700 dark:text-red-400', color: '#b91c1c', bgClass: 'bg-red-100 dark:bg-red-950' },
  BLOCK: { labelKey: 'trade.check.BLOCK', icon: 'close-circle', textClass: 'text-red-700 dark:text-red-400', color: '#b91c1c', bgClass: 'bg-red-100 dark:bg-red-950' },
};

/** Разбить на батчи не больше `max` (§4.7: max_transactions_per_request). */
export function planBatches<T>(items: T[], max: number): T[][] {
  const n = Math.max(1, Math.floor(max));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}

/** MWA ERROR_TOO_MANY_PAYLOADS: кошелёк отказал до подписи — можно слать меньшими батчами. */
export const isTooManyPayloads = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? '') === 'ERROR_TOO_MANY_PAYLOADS';

/** Сумма из поля ввода: положительное число или null. */
export function parseAmount(s: string): number | null {
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Для txConfirm: (транзакция, подпись) по порядку bundle. */
export function pairSignatures(bundle: TxBundle, sigs: string[]) {
  if (sigs.length !== bundle.transactions.length) throw new Error('signature count mismatch');
  return bundle.transactions.map((tx, i) => ({ purpose: tx.purpose, refId: tx.refId, signature: sigs[i] }));
}
