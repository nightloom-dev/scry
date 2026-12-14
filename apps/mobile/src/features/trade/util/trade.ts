// Чистая логика Guarded Trade §4.8: вердикт цены -> кнопка, батчи подписи, разбор bundle.
import type { ArmRequest, TradeQuoteResponse } from '@scry/shared';
import type { Fill } from '../../wallet/util/sign-bundle';
import { ApiClientError } from '../../../lib/api/client';
import { apiErrorKey, formatPct, formatUsd } from '../../../lib/format';
import { t } from '../../../lib/i18n';

type Check = TradeQuoteResponse['check'];

/** Дефолты взвода: floorPct null — «Auto», порог считает сервер (ADR-0008). */
export const DEFAULT_ARM: ArmRequest = { floorPct: null, stageB: false, sensitivity: 'normal' };

/** Параметры взвода по умолчанию: порог Auto, чувствительность — из настройки (Настройки). */
export const armDefaults = (sensitivity: ArmRequest['sensitivity']): ArmRequest => ({ ...DEFAULT_ARM, sensitivity });

/** Показ порога: число (ручной, либо итог сервера при Auto) + признак авто; null — числа ещё нет. */
export const floorView = (requested: number | null, resolved?: number | null) =>
  ({ pct: requested ?? resolved ?? null, auto: requested === null });

export const PRESETS = { SOL: [0.1, 0.5, 1], USD: [10, 25, 50] } as const;

export type ButtonMode = 'disabled' | 'hold' | 'press';

/** BLOCK, нет транзакций или котировка протухла — неактивна; WARN — удержание; OK — тап. */
export function buttonMode(q: Pick<TradeQuoteResponse, 'check' | 'bundle' | 'expiresAt'> | undefined, now: number): ButtonMode {
  if (!q || q.check === 'BLOCK' || !q.bundle || !(Date.parse(q.expiresAt) > now)) return 'disabled';
  return q.check === 'WARN' ? 'hold' : 'press';
}

/** WARN only because there is no reference price. */
export const isNoReferenceOnly = (q: Pick<TradeQuoteResponse, 'check' | 'checkReasons'>) =>
  q.check === 'WARN' && q.checkReasons.length > 0 && q.checkReasons.every((r) => r.key === 'check.no_reference');

/** Drill buys a devnet training token that has no market price: there the missing reference is expected, so the WARN gets a neutral look (the hold stays). */
export const isTrainingBuy = (q: Pick<TradeQuoteResponse, 'check' | 'checkReasons'>, fixed: boolean, net: 'devnet' | 'mainnet') =>
  fixed && net === 'devnet' && isNoReferenceOnly(q);

/** Тон значений проверки цены (§11.5: цвет дублируется бейджем и текстом). */
export const CHECK_TONE: Record<Check, 'ink' | 'caution' | 'danger'> = { OK: 'ink', WARN: 'caution', BLOCK: 'danger' };

/** Знаковый процент отклонения: `+3.8%`, `+0.07%`; null — нет референсной цены. */
export const deviationText = (bps: number | null) => (bps === null ? null : formatPct(Number((bps / 100).toFixed(2))));

/** Пояснение под проверкой цены (BuyWarn/BuyBlocked): ключ i18n и параметры; OK и WARN без референса — null (причины даёт сервер). */
export function priceNote(q: Pick<TradeQuoteResponse, 'check' | 'deviationBps' | 'lossUsd' | 'checkReasons'>): { key: string; params?: Record<string, string> } | null {
  if (q.check === 'OK' || !q.checkReasons.some((r) => r.key === 'check.deviation')) return null; // пояснение — только если причина в отклонении
  if (q.check === 'BLOCK') return q.lossUsd === null ? { key: 'trade.block' } : { key: 'trade.block_loss', params: { usd: formatUsd(q.lossUsd) } };
  if (q.deviationBps === null) return null;
  const pct = String(Math.abs(Number((q.deviationBps / 100).toFixed(2))));
  if (q.deviationBps <= 0) return { key: 'trade.warn_off', params: { pct } };
  return q.lossUsd === null ? { key: 'trade.warn_over_pct', params: { pct } } : { key: 'trade.warn_over', params: { pct, usd: formatUsd(q.lossUsd) } };
}

/** Цена за токен по сумме в USD и полученному количеству; в SOL курса нет — null. */
export const paidPriceUsd = (unit: 'USD' | 'SOL', value: number, out: number) => (unit === 'USD' && out > 0 ? value / out : null);

/**
 * Итог покупки (BuyDone): при `fill` из txConfirm (ADR-0024) — фактически получено и цена исполнения;
 * иначе (нет поля или цены) — как раньше, из котировки.
 */
export function doneView(quotedOut: number, quotePrice: number | null, fill?: Fill | null) {
  return { out: fill ? fill.outUi : quotedOut, price: fill?.priceUsd ?? quotePrice, executed: fill?.priceUsd != null };
}

/** `1,000`: тысячи или дробь — не гадаем, просим ввести точкой. */
export const isAmbiguousAmount = (s: string) => /^[1-9]\d{0,2},\d{3}$/.test(s);

/** Сумма из поля ввода: положительное десятичное число или null (без hex/экспоненты/разделителей тысяч). */
export function parseAmount(s: string): number | null {
  if (!/^\d*[.,]?\d+$/.test(s) || isAmbiguousAmount(s)) return null; // '1,000' — тысячи или дробь? не гадаем
  const n = Number(s.replace(',', '.'));
  return n > 0 ? n : null;
}

/** Сумма в USD при первом открытии Trade; дальше — последняя подтверждённая. */
export const DEFAULT_USD = 25;
/** Ключ последней суммы: по сети, чтобы сумма Drill на devnet не подставлялась в mainnet. */
export const lastUsdKey = (net: 'devnet' | 'mainnet') => `trade.lastUsd.${net}`;
/** Начальный текст поля: последняя подтверждённая сумма из хранилища, иначе пресет по умолчанию. */
export const initialAmount = (last: string | null | undefined) => (parseAmount(last ?? '') !== null ? (last as string) : String(DEFAULT_USD));

/** Пауза перед повтором после сбоя обновления котировки, если Retry-After нет (запас от лимита 240/ч, ≈120/ч). */
export const QUOTE_ERROR_RETRY_MS = 30_000;

/** Retry-After 429 в мс; нет заголовка или не 429 — null. */
const rateLimitMs = (e: unknown) => (e instanceof ApiClientError && e.status === 429 && e.retryAfterSec ? e.retryAfterSec * 1000 : null);

/**
 * `refetchInterval` котировки: до протухания (не чаще 5 с); после сбоя — Retry-After при 429, иначе 30 с, не 5 с подряд.
 * Без данных: 429 с Retry-After — один перезапрос по его истечении, прочие сбои — вручную («Refresh»).
 */
export function quoteRefetchMs(state: { data?: { expiresAt: string }; error: unknown }, now = Date.now()): number | false {
  if (!state.data) return rateLimitMs(state.error) ?? false;
  if (state.error) return rateLimitMs(state.error) ?? QUOTE_ERROR_RETRY_MS;
  return Math.max(5000, Date.parse(state.data.expiresAt) - now);
}

/** Сбой обновления (вызывать, когда котировка уже показана): она устарела, возраст — секунды с последнего успеха; иначе null. */
export const staleQuote = (s: { isError: boolean; dataUpdatedAt: number }, now: number): { ageSec: number } | null =>
  s.isError ? { ageSec: Math.max(0, Math.floor((now - s.dataUpdatedAt) / 1000)) } : null;

/** Сколько секунд до конца Retry-After после 429 (с момента ошибки); 0 — можно обновлять. */
export const retryWaitSec = (error: unknown, errorUpdatedAt: number, now: number) => {
  const ms = rateLimitMs(error);
  return ms === null ? 0 : Math.max(0, Math.ceil((errorUpdatedAt + ms - now) / 1000));
};

/** Причина сбоя для UI: только лимит (с Retry-After); общий «не удалось» не дублируем. */
export const rateLimitText = (e: unknown) => (apiErrorKey(e) === 'error.rate_limited' ? t('error.rate_limited') : null);

/** Текст сбоя котировки: на 429 — про лимит (срок — отсчётом на кнопке Refresh), для пула/сети без поддержки — своя причина, иначе общий. */
export const quoteErrorText = (e: unknown) => {
  const key = apiErrorKey(e);
  return key === 'error.rate_limited' || key === 'error.pool_unsupported' || key === 'error.mainnet_unsupported' ? t(key) : t('trade.quote_error');
};
