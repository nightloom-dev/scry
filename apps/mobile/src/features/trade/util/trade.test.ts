import { TradeQuoteResponse } from '@scry/shared';
import ok from '@scry/shared/fixtures/tradeQuote.json';
import block from '@scry/shared/fixtures/tradeQuote.block.json';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '../../../lib/api/client';
import { t } from '../../../lib/i18n';
import { buttonMode, quoteErrorText, quoteRefetchMs, quoteSignable, QUOTE_ERROR_RETRY_MS, QUOTE_REFRESH_MS, QUOTE_SIGN_MAX_AGE_MS, staleQuote, retryWaitSec, rateLimitText, CHECK_TONE, DEFAULT_ARM, deviationText, doneView, floorView, paidPriceUsd, parseAmount, initialAmount, lastUsdKey, isAmbiguousAmount, isNoReferenceOnly, isTrainingBuy, priceNote } from './trade';

const okQ = TradeQuoteResponse.parse(ok);
const blockQ = TradeQuoteResponse.parse(block);
const before = Date.parse(okQ.expiresAt) - 1000;
const after = Date.parse(okQ.expiresAt) + 1000;

describe('buttonMode', () => {
  it('BLOCK from the fixture is disabled, OK is a tap, WARN is a hold', () => {
    expect(buttonMode(blockQ, before)).toBe('disabled');
    expect(buttonMode(okQ, before)).toBe('press');
    expect(buttonMode({ ...okQ, check: 'WARN' }, before)).toBe('hold');
    expect(buttonMode(undefined, before)).toBe('disabled');
    expect(buttonMode({ ...okQ, bundle: null }, before)).toBe('disabled');
  });
  it('an expired quote is disabled', () => {
    expect(buttonMode(okQ, after)).toBe('disabled');
    expect(buttonMode({ ...okQ, check: 'WARN' }, after)).toBe('disabled');
  });
});

describe('lastUsdKey', () => {
  it('one per network', () => {
    expect(lastUsdKey('devnet')).not.toBe(lastUsdKey('mainnet'));
    expect(lastUsdKey('mainnet')).toBe('trade.lastUsd.mainnet');
  });
});

describe('initialAmount', () => {
  it('last amount, otherwise $25', () => {
    expect(initialAmount('7.5')).toBe('7.5');
    expect(initialAmount(null)).toBe('25');
    expect(initialAmount('abc')).toBe('25');
    expect(initialAmount('0')).toBe('25');
  });
});

describe('parseAmount', () => {
  it('strict parsing', () => {
    expect(parseAmount('0,5')).toBe(0.5);
    expect(parseAmount('.5')).toBe(0.5);
    expect(parseAmount('2')).toBe(2);
    expect(parseAmount('0,001')).toBe(0.001);
    expect(isAmbiguousAmount('1,000')).toBe(true);
    expect(isAmbiguousAmount('0,500')).toBe(false);
    for (const bad of ['0', '', 'abc', '0x10', '1e3', '1,000', '-1', ' 1', '1.', '1.2.3']) expect(parseAmount(bad), bad).toBeNull();
  });
});

describe('floorView / DEFAULT_ARM', () => {
  it('the arm threshold defaults to Auto (null)', () => {
    expect(DEFAULT_ARM.floorPct).toBeNull();
    expect(floorView(null, 27)).toEqual({ pct: 27, auto: true });
    expect(floorView(null, undefined)).toEqual({ pct: null, auto: true });
    expect(floorView(null, null)).toEqual({ pct: null, auto: true });
    expect(floorView(35, 27)).toEqual({ pct: 35, auto: false });
  });
});

describe('price check: OK/WARN/BLOCK view', () => {
  it('value tone by level', () => {
    expect([CHECK_TONE.OK, CHECK_TONE.WARN, CHECK_TONE.BLOCK]).toEqual(['ink', 'caution', 'danger']);
  });
  it('signed deviation, null without a reference', () => {
    expect(deviationText(380)).toBe('+3.8%');
    expect(deviationText(7)).toBe('+0.07%');
    expect(deviationText(-120)).toBe('\u22121.2%');
    expect(deviationText(null)).toBeNull();
  });
  it('note: BLOCK and WARN; OK and WARN without a reference get no text', () => {
    expect(priceNote(okQ)).toBeNull();
    expect(priceNote({ check: 'WARN', checkReasons: [], deviationBps: 0, lossUsd: null })).toBeNull();
    expect(priceNote({ checkReasons: [{ key: 'check.deviation', params: { bps: 1 } }], check: 'WARN', deviationBps: 380, lossUsd: 0.95 })).toEqual({ key: 'trade.warn_over', params: { pct: '3.8', usd: '$0.95' } });
    expect(priceNote({ checkReasons: [{ key: 'check.deviation', params: { bps: 1 } }], check: 'WARN', deviationBps: 380, lossUsd: null })).toEqual({ key: 'trade.warn_over_pct', params: { pct: '3.8' } });
    expect(priceNote({ checkReasons: [{ key: 'check.deviation', params: { bps: 1 } }], check: 'WARN', deviationBps: -250, lossUsd: null })).toEqual({ key: 'trade.warn_off', params: { pct: '2.5' } });
    expect(priceNote({ checkReasons: [{ key: 'check.deviation', params: { bps: 1 } }], check: 'WARN', deviationBps: null, lossUsd: null })).toBeNull();
    expect(priceNote({ checkReasons: [{ key: 'check.deviation', params: { bps: 1 } }], check: 'BLOCK', deviationBps: 1420, lossUsd: 3.55 })).toEqual({ key: 'trade.block_loss', params: { usd: '$3.55' } });
    expect(priceNote({ checkReasons: [{ key: 'check.deviation', params: { bps: 1 } }], check: 'BLOCK', deviationBps: null, lossUsd: null })).toEqual({ key: 'trade.block' });
  });
  it('buy price is computed only for a USD amount', () => {
    expect(paidPriceUsd('USD', 25, 5000)).toBe(0.005);
    expect(paidPriceUsd('SOL', 1, 5000)).toBeNull();
    expect(paidPriceUsd('USD', 25, 0)).toBeNull();
  });
});

describe('doneView (ADR-0024)', () => {
  it('no fill: taken from the quote', () => {
    expect(doneView(100, 0.25, undefined)).toEqual({ out: 100, price: 0.25, executed: false });
    expect(doneView(100, null, null)).toEqual({ out: 100, price: null, executed: false });
  });
  it('fill: received amount and execution price; without a price in fill, the quote price', () => {
    expect(doneView(100, 0.25, { outUi: 98, priceUsd: 0.26 })).toEqual({ out: 98, price: 0.26, executed: true });
    expect(doneView(100, 0.25, { outUi: 98, priceUsd: null })).toEqual({ out: 98, price: 0.25, executed: false });
  });
});

describe('quoteRefetchMs / quoteErrorText', () => {
  const data = { expiresAt: okQ.expiresAt };
  const now = Date.parse(okQ.expiresAt) - 20_000;
  const quote = (state: { data?: { expiresAt: string }; error: unknown; dataUpdatedAt?: number }, at: number) => quoteRefetchMs({ dataUpdatedAt: 0, ...state }, at);
  it('no error: when the quote is 16 s old or expires, whichever is first, not more often than 5 s; no data: do not poll', () => {
    expect(quote({ data, error: null, dataUpdatedAt: now - 4000 }, now)).toBe(QUOTE_REFRESH_MS - 4000);
    expect(quote({ data, error: null, dataUpdatedAt: now - QUOTE_REFRESH_MS }, now)).toBe(5000);
    expect(quote({ data, error: null, dataUpdatedAt: now + 10_000 }, now)).toBe(20_000); // expiry comes first
    expect(quote({ data, error: null, dataUpdatedAt: now }, Date.parse(okQ.expiresAt))).toBe(5000);
    expect(quote({ error: null }, now)).toBe(false);
  });
  it('a quote may be signed while younger than 20 s', () => {
    expect(quoteSignable(now - QUOTE_SIGN_MAX_AGE_MS + 1, now)).toBe(true);
    expect(quoteSignable(now - QUOTE_SIGN_MAX_AGE_MS, now)).toBe(false);
  });
  it('429 with Retry-After: not before Retry-After', () => {
    expect(quote({ data, error: new ApiClientError('rate_limited', 'x', 429, 600) }, now)).toBe(600_000);
  });
  it('other errors and a 429 without Retry-After: 30 s pause, not 5 s', () => {
    expect(quote({ data, error: new ApiClientError('rate_limited', 'x', 429) }, now)).toBe(QUOTE_ERROR_RETRY_MS);
    expect(quote({ data, error: new ApiClientError('internal', 'x', 500, 3) }, now)).toBe(QUOTE_ERROR_RETRY_MS);
    expect(quote({ data, error: new Error('network') }, now)).toBe(QUOTE_ERROR_RETRY_MS);
  });
  it('no data: a 429 with Retry-After refetches once it elapses, other failures wait for a manual refresh', () => {
    expect(quote({ error: new ApiClientError('rate_limited', 'x', 429, 90) }, now)).toBe(90_000);
    expect(quote({ error: new ApiClientError('rate_limited', 'x', 429) }, now)).toBe(false);
    expect(quote({ error: new Error('network') }, now)).toBe(false);
  });
  it('text: a 429 gives the rate limit, pool_unsupported and mainnet_unsupported their own text, anything else trade.quote_error', () => {
    expect(quoteErrorText(new ApiClientError('rate_limited', 'x', 429, 600))).toBe(t('error.rate_limited'));
    expect(quoteErrorText(new ApiClientError('rate_limited', 'x', 429))).toBe(t('error.rate_limited'));
    expect(quoteErrorText(new ApiClientError('pool_unsupported', 'x', 409))).toBe(t('error.pool_unsupported'));
    expect(quoteErrorText(new ApiClientError('mainnet_unsupported', 'x', 501))).toBe(t('error.mainnet_unsupported'));
    expect(quoteErrorText(new ApiClientError('weird', 'x', 500))).toBe(t('trade.quote_error'));
    expect(quoteErrorText(new Error('boom'))).toBe(t('trade.quote_error'));
  });
});

describe('staleQuote / retryWaitSec / rateLimitText', () => {
  afterEach(() => vi.useRealTimers());
  it('a failure with a quote shown makes it stale, and its age grows with the timer', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const s = { isError: true, dataUpdatedAt: Date.now() };
    expect(staleQuote(s, Date.now())?.ageSec).toBe(0);
    vi.advanceTimersByTime(40_500);
    expect(staleQuote(s, Date.now())?.ageSec).toBe(40);
  });
  it('no error: not stale; a clock set back never gives a negative age', () => {
    expect(staleQuote({ isError: false, dataUpdatedAt: 0 }, 5000)).toBeNull();
    expect(staleQuote({ isError: true, dataUpdatedAt: 9000 }, 5000)?.ageSec).toBe(0);
  });
  it('retryWaitSec: counts down to the end of Retry-After, then 0; not a 429 gives 0', () => {
    const e = new ApiClientError('rate_limited', 'x', 429, 600);
    expect(retryWaitSec(e, 1_000, 1_000 + 100_000)).toBe(500);
    expect(retryWaitSec(e, 1_000, 1_000 + 600_000)).toBe(0);
    expect(retryWaitSec(e, 1_000, 1_000 + 700_000)).toBe(0);
    expect(retryWaitSec(new Error('x'), 0, 5)).toBe(0);
  });
  it('rateLimitText: only the rate limit, a generic failure gives null', () => {
    expect(rateLimitText(new ApiClientError('rate_limited', 'x', 429, 600))).toBe(t('error.rate_limited'));
    expect(rateLimitText(new Error('boom'))).toBeNull();
  });
});

describe('isNoReferenceOnly', () => {
  const noRef = { key: 'check.no_reference', params: {} };
  it('is true only for WARN caused solely by a missing reference price', () => {
    expect(isNoReferenceOnly({ check: 'WARN', checkReasons: [noRef] })).toBe(true);
    expect(isNoReferenceOnly({ check: 'WARN', checkReasons: [noRef, { key: 'check.deviation', params: { bps: 1 } }] })).toBe(false);
    expect(isNoReferenceOnly({ check: 'WARN', checkReasons: [] })).toBe(false);
    expect(isNoReferenceOnly({ check: 'BLOCK', checkReasons: [noRef] })).toBe(false);
    expect(isNoReferenceOnly({ check: 'OK', checkReasons: [noRef] })).toBe(false);
  });
  it('keeps the hold, and the warn look outside the devnet Drill', () => {
    const q = { check: 'WARN' as const, checkReasons: [noRef] };
    expect(isTrainingBuy(q, true, 'devnet')).toBe(true);
    expect(isTrainingBuy(q, false, 'devnet')).toBe(false);
    expect(isTrainingBuy(q, true, 'mainnet')).toBe(false);
    expect(isTrainingBuy({ check: 'BLOCK', checkReasons: [noRef] }, true, 'devnet')).toBe(false);
    expect(buttonMode(TradeQuoteResponse.parse({ ...ok, ...q }), 0)).toBe('hold');
  });
});
