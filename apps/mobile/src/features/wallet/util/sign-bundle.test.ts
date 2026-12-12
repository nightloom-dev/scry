import { TradeQuoteResponse } from '@scry/shared';
import ok from '@scry/shared/fixtures/tradeQuote.json';
import { describe, expect, it } from 'vitest';
import { confirmKnown, isSignDeclined, outcomeKey, isStatusUnknown, isStatusUnknownFor, isTooManyPayloads, pairSignatures, planBatches } from './sign-bundle';

const okQ = TradeQuoteResponse.parse(ok);

describe('isStatusUnknownFor', () => {
  it('mwa: только -4', () => {
    expect(isStatusUnknownFor('mwa', { code: -4 })).toBe(true);
    expect(isStatusUnknownFor('mwa', { code: 'wallet-error' })).toBe(false);
    expect(isStatusUnknownFor('mwa', { code: -3 })).toBe(false);
  });
  it('seeker: отказ пользователя — нет, любая другая ошибка — да (защита от двойной покупки)', () => {
    for (const code of ['cancelled', 'authorization-declined', 'request-declined']) expect(isStatusUnknownFor('seeker', { code })).toBe(false);
    for (const code of ['wallet-error', 'session-closed', 'association-failed', 'not-configured']) expect(isStatusUnknownFor('seeker', { code })).toBe(true);
    expect(isStatusUnknownFor('seeker', new Error('boom'))).toBe(true);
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

describe('confirmKnown (A-60)', () => {
  const b = okQ.bundle!;
  const ok = async () => ({ status: 'confirmed' });
  it('частичный бандл: txConfirm только для известных подписей, итог pending', async () => {
    const seen: string[] = [];
    const confirms = await confirmKnown(b, ['s1'], async (p) => (seen.push(p.signature + ':' + p.purpose), { status: 'confirmed' }));
    expect(seen).toEqual(['s1:buy']);
    expect(confirms).toEqual(['confirmed']);
    expect(outcomeKey({ unknown: true, partial: false, confirms }, 'trade')).toBe('trade.pending');
  });
  it('ошибка txConfirm — unknown, не failed', async () => {
    expect(await confirmKnown(b, ['s1'], async () => { throw new Error('net'); })).toEqual(['unknown']);
  });
  it('полный отказ (ноль подписей): txConfirm не вызывается', async () => {
    let n = 0;
    expect(await confirmKnown(b, [], async () => (n++, { status: 'confirmed' }))).toEqual([]);
    expect(n).toBe(0);
  });
  it('полный успех: confirm на каждую', async () => {
    expect(await confirmKnown(b, ['s1', 's2'], ok)).toEqual(['confirmed', 'confirmed']);
    expect(outcomeKey({ unknown: false, partial: false, confirms: ['confirmed', 'confirmed'] }, 'trade')).toBe('trade.done');
  });
});
