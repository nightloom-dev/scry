import { TradeQuoteResponse } from '@scry/shared';
import ok from '@scry/shared/fixtures/tradeQuote.json';
import { describe, expect, it } from 'vitest';
import { confirmKnown, settleSign, outcomeKey, pairSignatures, planBatches } from './sign-bundle';
import { isSignDeclined, isStatusUnknown, isStatusUnknownFor, isTooManyPayloads } from './wallet-error';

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
  it('приоритет: провал, неизвестно, частично, ожидание, готово', () => {
    expect(outcomeKey({ unknown: true, partial: false, confirms: [] }, 'guard')).toBe('guard.pending');
    expect(outcomeKey({ unknown: false, partial: true, confirms: ['confirmed'] }, 'trade')).toBe('trade.partial');
    expect(outcomeKey({ unknown: false, partial: false, confirms: ['failed'] }, 'guard')).toBe('guard.failed');
    expect(outcomeKey({ unknown: false, partial: false, confirms: ['confirmed', 'unknown'] }, 'guard')).toBe('guard.pending');
    expect(outcomeKey({ unknown: false, partial: false, confirms: ['confirmed'] }, 'trade')).toBe('trade.done');
  });
});

const b = okQ.bundle!;
const confirmed = async () => ({ status: 'confirmed' as const });
const spy = (status: 'confirmed' | 'failed' | 'pending' = 'confirmed') => {
  const seen: string[] = [];
  return { seen, fn: async (p: { signature: string; purpose: string }) => (seen.push(`${p.signature}:${p.purpose}`), { status }) };
};

describe('confirmKnown', () => {
  it('ошибка txConfirm — unknown, не failed', async () => {
    expect(await confirmKnown(b, ['s1'], async () => { throw new Error('net'); })).toEqual(['unknown']);
  });
});

describe('settleSign (A-60)', () => {
  it.each([
    ['mwa', { code: -4 }],
    ['seeker', { code: 'wallet-error' }],
  ] as const)('%s: статус неизвестен после [s1] — confirm только s1:buy, unknown, не partial', async (path, err) => {
    const c = spy();
    const r = await settleSign(path, b, ['s1'], err, c.fn);
    expect(c.seen).toEqual(['s1:buy']);
    expect(r).toMatchObject({ unknown: true, partial: false, confirms: ['confirmed'], walletError: undefined });
    expect(outcomeKey(r, 'trade')).toBe('trade.pending');
  });
  it.each(['request-declined', 'cancelled'])('seeker %s после [s1]: confirm buy, partial, walletError (Arm now)', async (code) => {
    const c = spy();
    const err = { code };
    const r = await settleSign('seeker', b, ['s1'], err, c.fn);
    expect(c.seen).toEqual(['s1:buy']);
    expect(r).toMatchObject({ unknown: false, partial: true, walletError: err });
    expect(outcomeKey(r, 'trade')).toBe('trade.partial');
  });
  it('отказ -3 без подписей: бросает, confirm не вызывается', async () => {
    const c = spy();
    const err = { code: -3 };
    await expect(settleSign('mwa', b, [], err, c.fn)).rejects.toBe(err);
    expect(c.seen).toEqual([]);
  });
  it('-4 без подписей: unknown, ноль вызовов', async () => {
    const c = spy();
    const r = await settleSign('mwa', b, [], { code: -4 }, c.fn);
    expect(c.seen).toEqual([]);
    expect(r).toMatchObject({ unknown: true, partial: false, confirms: [] });
  });
  it('полный успех: done', async () => {
    const r = await settleSign('mwa', b, ['s1', 's2'], undefined, confirmed);
    expect(r).toMatchObject({ unknown: false, partial: false, confirms: ['confirmed', 'confirmed'] });
    expect(outcomeKey(r, 'trade')).toBe('trade.done');
  });
  it('известный провал buy важнее unknown', async () => {
    const r = await settleSign('seeker', b, ['s1'], { code: 'wallet-error' }, spy('failed').fn);
    expect(r.unknown).toBe(true);
    expect(outcomeKey(r, 'trade')).toBe('trade.failed');
  });
});
