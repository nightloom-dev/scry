// Pure Guarded Trade logic: price verdict -> button, signing batches, bundle parsing.
import type { ArmRequest, TradeQuoteResponse } from '@scry/shared';
import type { Fill } from '../../wallet/util/sign-bundle';
import { ApiClientError } from '../../../lib/api/client';
import { apiErrorKey, formatPct, formatUsd } from '../../../lib/format';
import { t } from '../../../lib/i18n';

type Check = TradeQuoteResponse['check'];

/** Arm defaults: floorPct null means "Auto"; the server computes the threshold (ADR-0008). */
export const DEFAULT_ARM: ArmRequest = { floorPct: null, stageB: false, sensitivity: 'normal' };

/** Default arm parameters: Auto threshold, sensitivity from Settings. */
export const armDefaults = (sensitivity: ArmRequest['sensitivity']): ArmRequest => ({ ...DEFAULT_ARM, sensitivity });

/** Threshold display: a number (manual, or the server result under Auto) plus an auto flag; null while there is no number yet. */
export const floorView = (requested: number | null, resolved?: number | null) =>
  ({ pct: requested ?? resolved ?? null, auto: requested === null });

export const PRESETS = { SOL: [0.1, 0.5, 1], USD: [10, 25, 50] } as const;

export type ButtonMode = 'disabled' | 'hold' | 'press';

/** BLOCK, no transactions or an expired quote: disabled; WARN: hold; OK: tap. */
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

/** Tone of the price check values (color is never the only signal: a badge and text repeat it). */
export const CHECK_TONE: Record<Check, 'ink' | 'caution' | 'danger'> = { OK: 'ink', WARN: 'caution', BLOCK: 'danger' };

/** Signed deviation percent: `+3.8%`, `+0.07%`; null when there is no reference price. */
export const deviationText = (bps: number | null) => (bps === null ? null : formatPct(Number((bps / 100).toFixed(2))));

/** Note under the price check: i18n key and params; null for OK and for WARN without a reference (the server gives those reasons). */
export function priceNote(q: Pick<TradeQuoteResponse, 'check' | 'deviationBps' | 'lossUsd' | 'checkReasons'>): { key: string; params?: Record<string, string> } | null {
  if (q.check === 'OK' || !q.checkReasons.some((r) => r.key === 'check.deviation')) return null; // a note only when the reason is the deviation
  if (q.check === 'BLOCK') return q.lossUsd === null ? { key: 'trade.block' } : { key: 'trade.block_loss', params: { usd: formatUsd(q.lossUsd) } };
  if (q.deviationBps === null) return null;
  const pct = String(Math.abs(Number((q.deviationBps / 100).toFixed(2))));
  if (q.deviationBps <= 0) return { key: 'trade.warn_off', params: { pct } };
  return q.lossUsd === null ? { key: 'trade.warn_over_pct', params: { pct } } : { key: 'trade.warn_over', params: { pct, usd: formatUsd(q.lossUsd) } };
}

/** Price per token from the USD amount and the received quantity; for a SOL amount there is no USD rate, so null. */
export const paidPriceUsd = (unit: 'USD' | 'SOL', value: number, out: number) => (unit === 'USD' && out > 0 ? value / out : null);

/**
 * Buy result: with `fill` from txConfirm (ADR-0024), the actually received amount and execution price;
 * without `fill`, both come from the quote; a `fill` without a price keeps its amount and uses the quote price.
 */
export function doneView(quotedOut: number, quotePrice: number | null, fill?: Fill | null) {
  return { out: fill ? fill.outUi : quotedOut, price: fill?.priceUsd ?? quotePrice, executed: fill?.priceUsd != null };
}

/** `1,000` could be thousands or a fraction: do not guess, ask for a dot. */
export const isAmbiguousAmount = (s: string) => /^[1-9]\d{0,2},\d{3}$/.test(s);

/** Amount from the input field: a positive decimal number or null (no hex, exponent or thousands separators). */
export function parseAmount(s: string): number | null {
  if (!/^\d*[.,]?\d+$/.test(s) || isAmbiguousAmount(s)) return null; // '1,000' may be thousands or a fraction: do not guess
  const n = Number(s.replace(',', '.'));
  return n > 0 ? n : null;
}

/** USD amount on the first open of Trade; after that, the last confirmed one. */
export const DEFAULT_USD = 25;
/** Key of the last amount, per network, so a Drill amount on devnet is not carried over to mainnet. */
export const lastUsdKey = (net: 'devnet' | 'mainnet') => `trade.lastUsd.${net}`;
/** Initial field text: the last confirmed amount from storage, otherwise the default preset. */
export const initialAmount = (last: string | null | undefined) => (parseAmount(last ?? '') !== null ? (last as string) : String(DEFAULT_USD));

/** Pause before a retry after a quote refresh failure when there is no Retry-After (headroom under the 240/h limit, about 120/h). */
export const QUOTE_ERROR_RETRY_MS = 30_000;

/** Retry-After of a 429 in ms; null when there is no header or the error is not a 429. */
const rateLimitMs = (e: unknown) => (e instanceof ApiClientError && e.status === 429 && e.retryAfterSec ? e.retryAfterSec * 1000 : null);

/**
 * Age at which a shown quote is refetched. The quoted transactions carry a blockhash that stays valid for about 35 s after the quote
 * arrives (measured on devnet: valid at 34 s, expired at 38 s), while `expiresAt` is 60 s away, so a quote signed late reaches the
 * wallet with an expired transaction. 16 s keeps a card that stays open under the 240 quotes per hour limit (225/h).
 */
export const QUOTE_REFRESH_MS = 16_000;
/** A quote older than this is not signed: with a slow or paused refresh, the time left for the wallet would be too short. */
export const QUOTE_SIGN_MAX_AGE_MS = 20_000;
/** A hold on the buy button refetches a quote older than this, so the wallet gets transactions that are about a second old. */
export const QUOTE_HOLD_REFRESH_MS = 5000;
/** Whether a quote received at `dataUpdatedAt` may still be signed. Its periodic refresh being in flight does not block it. */
export const quoteSignable = (dataUpdatedAt: number, now: number) => now - dataUpdatedAt < QUOTE_SIGN_MAX_AGE_MS;

/**
 * Quote `refetchInterval`: when the quote is `QUOTE_REFRESH_MS` old or expires, whichever is first (not more often than every 5 s);
 * after a failure, Retry-After on a 429, otherwise 30 s, never 5 s in a row.
 * With no data: a 429 with Retry-After gets one refetch when it elapses; other failures wait for a manual "Refresh price".
 */
export function quoteRefetchMs(state: { data?: { expiresAt: string }; error: unknown; dataUpdatedAt: number }, now = Date.now()): number | false {
  if (!state.data) return rateLimitMs(state.error) ?? false;
  if (state.error) return rateLimitMs(state.error) ?? QUOTE_ERROR_RETRY_MS;
  return Math.max(5000, Math.min(Date.parse(state.data.expiresAt), state.dataUpdatedAt + QUOTE_REFRESH_MS) - now);
}

/** Refresh failure (call it once a quote is already shown): the quote is stale, age is seconds since the last success; otherwise null. */
export const staleQuote = (s: { isError: boolean; dataUpdatedAt: number }, now: number): { ageSec: number } | null =>
  s.isError ? { ageSec: Math.max(0, Math.floor((now - s.dataUpdatedAt) / 1000)) } : null;

/** Seconds left of Retry-After after a 429 (counted from the error); 0 means a refresh is allowed. */
export const retryWaitSec = (error: unknown, errorUpdatedAt: number, now: number) => {
  const ms = rateLimitMs(error);
  return ms === null ? 0 : Math.max(0, Math.ceil((errorUpdatedAt + ms - now) / 1000));
};

/** Failure reason for the UI: only the rate limit (with Retry-After); the generic "failed" text is not duplicated. */
export const rateLimitText = (e: unknown) => (apiErrorKey(e) === 'error.rate_limited' ? t('error.rate_limited') : null);

/** Quote failure text: on a 429, the rate limit (the wait is a countdown on the "Refresh price" button); a specific reason for an unsupported pool or network; otherwise the generic one. */
export const quoteErrorText = (e: unknown) => {
  const key = apiErrorKey(e);
  return key === 'error.rate_limited' || key === 'error.pool_unsupported' || key === 'error.mainnet_unsupported' ? t(key) : t('trade.quote_error');
};
