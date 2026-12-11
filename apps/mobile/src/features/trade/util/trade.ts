// Чистая логика Guarded Trade §4.8: вердикт цены -> кнопка, батчи подписи, разбор bundle.
import type { ArmParams, TradeQuoteResponse, TxBundle } from '@scry/shared';
import { LEVEL_VIEW } from '../../../lib/level-view';

type Check = TradeQuoteResponse['check'];

/** Дефолты взвода (§4.9 «от волатильности» — до scry-0ow.13 фиксированные; середина диапазона 15–60). */
// ponytail: фиксированный дефолт; порог от волатильности — decision лида (до него UI порога в 0ow.13).
export const DEFAULT_ARM: ArmParams = { floorPct: 30, stageB: false, sensitivity: 'normal' };

/** WARN — подтверждение удержанием (§4.8 п.3). */
export const HOLD_MS = 1500;

export const PRESETS = { SOL: [0.1, 0.5, 1], USD: [10, 50, 100] } as const;

export type ButtonMode = 'disabled' | 'hold' | 'press';

/** BLOCK, нет транзакций или котировка протухла — неактивна; WARN — удержание; OK — тап. */
export function buttonMode(q: Pick<TradeQuoteResponse, 'check' | 'bundle' | 'expiresAt'> | undefined, now: number): ButtonMode {
  if (!q || q.check === 'BLOCK' || !q.bundle || !(Date.parse(q.expiresAt) > now)) return 'disabled';
  return q.check === 'WARN' ? 'hold' : 'press';
}

/** §11.5: цвет + текст + иконка; стили уровней берём у X-Ray, чтобы не дублировать. */
export const CHECK_VIEW: Record<Check, typeof LEVEL_VIEW.CLEAN> = {
  OK: { ...LEVEL_VIEW.CLEAN, labelKey: 'trade.check.OK' },
  WARN: { ...LEVEL_VIEW.DANGER, labelKey: 'trade.check.WARN' },
  BLOCK: { ...LEVEL_VIEW.DANGER, labelKey: 'trade.check.BLOCK' },
};

/** Разбить на батчи не больше `max` (§4.7: max_transactions_per_request). */
export function planBatches<T>(items: T[], max: number): T[][] {
  const n = Math.max(1, Math.floor(max));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}

// SolanaMobileWalletAdapterProtocolError.code — число (не строка ERROR_*): AUTHORIZATION_FAILED -1, NOT_SIGNED -3, NOT_SUBMITTED -4, TOO_MANY_PAYLOADS -5.
const code = (e: unknown) => (e as { code?: unknown } | null)?.code;

/** TOO_MANY_PAYLOADS (-5): кошелёк отказал до подписи — можно слать меньшими батчами. */
export const isTooManyPayloads = (e: unknown) => code(e) === -5;

/** Пользователь отказал в подписи в кошельке (-3 NOT_SIGNED, -1 отказ авторизации): не ошибка, нейтральный текст. */
export const isSignDeclined = (e: unknown) => code(e) === -3 || code(e) === -1;

/** NOT_SUBMITTED (-4): `data.signatures` (base64, null — не отправлена) -> непрерывный префикс отправленных. */
export function submittedPrefix(e: unknown): string[] {
  if (code(e) !== -4) return [];
  const sigs = (e as { data?: { signatures?: unknown } }).data?.signatures;
  if (!Array.isArray(sigs)) return [];
  const i = sigs.findIndex((x) => typeof x !== 'string');
  return (i < 0 ? sigs : sigs.slice(0, i)) as string[];
}

/** Сумма из поля ввода: положительное десятичное число или null (без hex/экспоненты/разделителей тысяч). */
export function parseAmount(s: string): number | null {
  if (!/^\d*[.,]?\d+$/.test(s) || /^\d+,\d{3}$/.test(s)) return null; // '1,000' — тысячи или дробь? не гадаем
  const n = Number(s.replace(',', '.'));
  return n > 0 ? n : null;
}

export const fmtNum = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 4 });

/** Для txConfirm: подписи — префикс bundle по индексу (меньше транзакций — частичный успех). */
export function pairSignatures(bundle: TxBundle, sigs: string[]) {
  if (sigs.length > bundle.transactions.length) throw new Error('too many signatures');
  return sigs.map((signature, i) => ({ purpose: bundle.transactions[i].purpose, refId: bundle.transactions[i].refId, signature }));
}
