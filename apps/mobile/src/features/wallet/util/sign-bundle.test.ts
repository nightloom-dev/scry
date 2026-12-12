import { TradeQuoteResponse } from '@scry/shared';
import ok from '@scry/shared/fixtures/tradeQuote.json';
import { describe, expect, it } from 'vitest';
import { isSignDeclined, outcomeKey, isStatusUnknown, isTooManyPayloads, pairSignatures, planBatches } from './sign-bundle';

const okQ = TradeQuoteResponse.parse(ok);

describe('planBatches', () => {
  it('[buy, arm] одним батчем при max>=2, иначе по одной', () => {
    expect(planBatches(['buy', 'arm'], 2)).toEqual([['buy', 'arm']]);
    expect(planBatches(['buy', 'arm'], 1)).toEqual([['buy'], ['arm']]);
    expect(planBatches(['buy', 'arm'], 0)).toEqual([['buy'], ['arm']]);
  });
});

describe('ошибки MWA', () => {
  it('числовые коды', () => {
    expect(isTooManyPayloads({ code: -5 })).toBe(true);
    expect(isTooManyPayloads({ code: 'ERROR_TOO_MANY_PAYLOADS' })).toBe(false);
    expect(isTooManyPayloads(new Error('x'))).toBe(false);
    expect(isSignDeclined({ code: -3 })).toBe(true);
    expect(isSignDeclined({ code: -1 })).toBe(true);
    expect(isSignDeclined({ code: 'request-declined' })).toBe(true);
    expect(isSignDeclined({ code: -4 })).toBe(false);
  });
  it('NOT_SUBMITTED (-4) — статус неизвестен', () => {
    expect(isStatusUnknown({ code: -4 })).toBe(true);
    expect(isStatusUnknown({ code: -3 })).toBe(false);
  });
});

describe('pairSignatures', () => {
  it('по индексу, допускается префикс', () => {
    expect(pairSignatures(okQ.bundle!, ['s1', 's2']).map((p) => p.purpose)).toEqual(['buy', 'arm']);
    expect(pairSignatures(okQ.bundle!, ['s1']).map((p) => p.purpose)).toEqual(['buy']);
    expect(() => pairSignatures(okQ.bundle!, ['a', 'b', 'c'])).toThrow();
  });
});

describe('outcomeKey', () => {
  it('приоритет: неизвестно, частично, провал, ожидание, готово', () => {
    expect(outcomeKey({ unknown: true, partial: false, confirms: [] }, 'guard')).toBe('guard.pending');
    expect(outcomeKey({ unknown: false, partial: true, confirms: ['confirmed'] }, 'trade')).toBe('trade.partial');
    expect(outcomeKey({ unknown: false, partial: false, confirms: ['failed'] }, 'guard')).toBe('guard.failed');
    expect(outcomeKey({ unknown: false, partial: false, confirms: ['confirmed', 'unknown'] }, 'guard')).toBe('guard.pending');
    expect(outcomeKey({ unknown: false, partial: false, confirms: ['confirmed'] }, 'trade')).toBe('trade.done');
  });
});
