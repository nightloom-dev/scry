import { TradeQuoteResponse } from '@scry/shared';
import ok from '@scry/shared/fixtures/tradeQuote.json';
import block from '@scry/shared/fixtures/tradeQuote.block.json';
import { describe, expect, it } from 'vitest';
import { buttonMode, isTooManyPayloads, pairSignatures, parseAmount, planBatches } from './trade';

const okQ = TradeQuoteResponse.parse(ok);
const blockQ = TradeQuoteResponse.parse(block);

describe('buttonMode', () => {
  it('BLOCK из фикстуры — кнопка неактивна, OK — тап, WARN — удержание', () => {
    expect(buttonMode(blockQ)).toBe('disabled');
    expect(buttonMode(okQ)).toBe('press');
    expect(buttonMode({ ...okQ, check: 'WARN' })).toBe('hold');
    expect(buttonMode(undefined)).toBe('disabled');
    expect(buttonMode({ ...okQ, bundle: null })).toBe('disabled');
  });
});

describe('planBatches', () => {
  it('[buy, arm] одним батчем при max>=2, иначе по одной', () => {
    expect(planBatches(['buy', 'arm'], 2)).toEqual([['buy', 'arm']]);
    expect(planBatches(['buy', 'arm'], 10)).toEqual([['buy', 'arm']]);
    expect(planBatches(['buy', 'arm'], 1)).toEqual([['buy'], ['arm']]);
    expect(planBatches(['buy', 'arm'], 0)).toEqual([['buy'], ['arm']]);
  });
});

describe('isTooManyPayloads / parseAmount / pairSignatures', () => {
  it('разбор', () => {
    expect(isTooManyPayloads({ code: 'ERROR_TOO_MANY_PAYLOADS' })).toBe(true);
    expect(isTooManyPayloads(new Error('x'))).toBe(false);
    expect(parseAmount('0,5')).toBe(0.5);
    expect(parseAmount('0')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
    expect(pairSignatures(okQ.bundle!, ['s1', 's2']).map((p) => p.purpose)).toEqual(['buy', 'arm']);
    expect(() => pairSignatures(okQ.bundle!, ['s1'])).toThrow();
  });
});
