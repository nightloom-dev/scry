// Чистая логика Guarded Trade §4.8: вердикт цены -> кнопка, батчи подписи, разбор bundle.
import type { ArmRequest, TradeQuoteResponse } from '@scry/shared';
import { LEVEL_VIEW } from '../../../lib/level-view';
import { HOLD_MS } from '../../../lib/ui/controls-logic';

export { HOLD_MS };

type Check = TradeQuoteResponse['check'];

/** Дефолты взвода: floorPct null — «Auto», порог считает сервер (ADR-0008). */
export const DEFAULT_ARM: ArmRequest = { floorPct: null, stageB: false, sensitivity: 'normal' };

/** Параметры взвода по умолчанию: порог Auto, чувствительность — из настройки (Настройки). */
export const armDefaults = (sensitivity: ArmRequest['sensitivity']): ArmRequest => ({ ...DEFAULT_ARM, sensitivity });

/** Показ порога: число (ручной, либо итог сервера при Auto) + признак авто; null — числа ещё нет. */
export const floorView = (requested: number | null, resolved?: number | null) =>
  ({ pct: requested ?? resolved ?? null, auto: requested === null });

/** WARN — подтверждение удержанием (§4.8 п.3). */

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
