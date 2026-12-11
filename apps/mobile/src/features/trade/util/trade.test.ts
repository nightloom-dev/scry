import { TradeQuoteResponse } from '@scry/shared';
import ok from '@scry/shared/fixtures/tradeQuote.json';
import block from '@scry/shared/fixtures/tradeQuote.block.json';
import { describe, expect, it } from 'vitest';
import { buttonMode, isSignDeclined, isTooManyPayloads, pairSignatures, parseAmount, planBatches, submittedPrefix } from './trade';

const okQ = TradeQuoteResponse.parse(ok);
const blockQ = TradeQuoteResponse.parse(block);
const before = Date.parse(okQ.expiresAt) - 1000;
const after = Date.parse(okQ.expiresAt) + 1000;

describe('buttonMode', () => {
  it('BLOCK из фикстуры — неактивна, OK — тап, WARN — удержание', () => {
    expect(buttonMode(blockQ, before)).toBe('disabled');
    expect(buttonMode(okQ, before)).toBe('press');
    expect(buttonMode({ ...okQ, check: 'WARN' }, before)).toBe('hold');
    expect(buttonMode(undefined, before)).toBe('disabled');
    expect(buttonMode({ ...okQ, bundle: null }, before)).toBe('disabled');
  });
  it('протухшая котировка — неактивна', () => {
    expect(buttonMode(okQ, after)).toBe('disabled');
    expect(buttonMode({ ...okQ, check: 'WARN' }, after)).toBe('disabled');
  });
});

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
    expect(isSignDeclined({ code: -4 })).toBe(false);
  });
  it('NOT_SUBMITTED: префикс отправленных до первого null', () => {
    expect(submittedPrefix({ code: -4, data: { signatures: ['a', null] } })).toEqual(['a']);
    expect(submittedPrefix({ code: -4, data: { signatures: [null, 'b'] } })).toEqual([]);
    expect(submittedPrefix({ code: -4 })).toEqual([]);
    expect(submittedPrefix({ code: -3, data: { signatures: ['a'] } })).toEqual([]);
  });
});

describe('parseAmount', () => {
  it('строгий разбор', () => {
    expect(parseAmount('0,5')).toBe(0.5);
    expect(parseAmount('.5')).toBe(0.5);
    expect(parseAmount('2')).toBe(2);
    for (const bad of ['0', '', 'abc', '0x10', '1e3', '1,000', '-1', ' 1', '1.', '1.2.3']) expect(parseAmount(bad), bad).toBeNull();
  });
});

describe('pairSignatures', () => {
  it('по индексу, допускается префикс', () => {
    expect(pairSignatures(okQ.bundle!, ['s1', 's2']).map((p) => p.purpose)).toEqual(['buy', 'arm']);
    expect(pairSignatures(okQ.bundle!, ['s1']).map((p) => p.purpose)).toEqual(['buy']);
    expect(() => pairSignatures(okQ.bundle!, ['a', 'b', 'c'])).toThrow();
  });
});
