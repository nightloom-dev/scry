// Чистая логика Guarded Trade §4.8: вердикт цены -> кнопка, батчи подписи, разбор bundle.
import type { ArmParams, TradeQuoteResponse } from '@scry/shared';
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

/** `1,000`: тысячи или дробь — не гадаем, просим ввести точкой. */
export const isAmbiguousAmount = (s: string) => /^[1-9]\d{0,2},\d{3}$/.test(s);

/** Сумма из поля ввода: положительное десятичное число или null (без hex/экспоненты/разделителей тысяч). */
export function parseAmount(s: string): number | null {
  if (!/^\d*[.,]?\d+$/.test(s) || isAmbiguousAmount(s)) return null; // '1,000' — тысячи или дробь? не гадаем
  const n = Number(s.replace(',', '.'));
  return n > 0 ? n : null;
}
