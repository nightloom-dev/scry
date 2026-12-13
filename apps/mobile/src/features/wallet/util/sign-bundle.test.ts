import { TradeQuoteResponse } from '@scry/shared';
import ok from '@scry/shared/fixtures/tradeQuote.json';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, SESSION_EXPIRED } from '../../../lib/api/client';
import { canResetOutcome, isPendingOutcome, type Confirm, confirmKnown, retryConfirm, needsRetry, settleSign, outcomeKey, pairSignatures, planBatches, sendBatches, notifySafe, retryAndNotify, watchSession } from './sign-bundle';
import { classifyWalletError, isStatusUnknownFor, isTooManyPayloads } from './wallet-error';

const okQ = TradeQuoteResponse.parse(ok);

describe('isStatusUnknownFor', () => {
  it('mwa: -4 и ошибки после invoke (A-63)', () => {
    for (const code of ['Timed out waiting for response', 'EUNSPECIFIED', 'Failed to end session']) expect(isStatusUnknownFor('mwa', { code })).toBe(true);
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
    expect(classifyWalletError({ code: -3 })).toBe('declined');
    expect(classifyWalletError({ code: -1 })).toBe('declined');
    expect(classifyWalletError({ code: 'request-declined' })).toBe('declined');
    expect(classifyWalletError({ code: -4 })).not.toBe('declined');
  });
  it('NOT_SUBMITTED (-4) — статус неизвестен', () => {
    expect(classifyWalletError({ code: -4 })).toBe('status-unknown');
    expect(classifyWalletError({ code: -3 })).not.toBe('status-unknown');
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
  it('сеть/5xx/статус 0 -> unknown (pending)', async () => {
    for (const e of [new TypeError('Network request failed'), new ApiClientError('x', 'm', 503), new ApiClientError('x', 'm', 0)])
      expect(await confirmKnown(b, ['s1'], async () => { throw e; })).toEqual(['unknown']);
  });
  it.each([400, 401])('ApiClientError %i -> unconfirmed', async (st) => {
    expect(await confirmKnown(b, ['s1'], async () => { throw new ApiClientError('x', 'm', st); })).toEqual(['unconfirmed']);
  });
});

describe('unconfirmed и повтор', () => {
  const rej = async () => { throw new ApiClientError('unauthorized', 'm', 401); };
  it('outcomeKey: unconfirmed, но failed важнее', () => {
    expect(outcomeKey({ unknown: false, partial: false, confirms: ['unconfirmed'] }, 'guard')).toBe('sign.unconfirmed');
    expect(outcomeKey({ unknown: false, partial: false, confirms: ['failed', 'unconfirmed'] }, 'guard')).toBe('guard.failed');
    expect(needsRetry({ unknown: false, partial: false, confirms: ['failed', 'unconfirmed'] })).toBe(false);
  });
  it('повтор вызывает только txConfirm по известным подписям; успех -> done', async () => {
    const r = await settleSign('mwa', b, ['s1', 's2'], undefined, rej);
    expect(needsRetry(r)).toBe(true);
    const c = spy();
    const r2 = await retryConfirm(b, r, c.fn);
    expect(c.seen).toEqual(['s1:buy', 's2:arm']);
    expect(outcomeKey(r2, 'trade')).toBe('trade.done');
    expect(needsRetry(r2)).toBe(false);
  });
  it('повтор не трогает уже confirmed; снова 401 -> unconfirmed', async () => {
    const c = spy();
    const confirms: Confirm[] = ['confirmed', 'unconfirmed'];
    const r = await retryConfirm(b, { signatures: ['s1', 's2'], unknown: false, partial: false, confirms }, async (p) => {
      c.seen.push(p.signature);
      return rej();
    });
    expect(c.seen).toEqual(['s2']);
    expect(r.confirms).toEqual(['confirmed', 'unconfirmed']);
  });
  it('второй повтор от показанного итога не откатывает confirmed и не зовёт confirmed/failed', async () => {
    const c = spy();
    const r1 = await retryConfirm(b, { signatures: ['s1', 's2'], unknown: false, partial: false, confirms: ['failed', 'unknown'] as Confirm[] }, c.fn);
    expect(c.seen).toEqual(['s2:arm']);
    const r2 = await retryConfirm(b, r1, rej);
    expect(r2.confirms).toEqual(['failed', 'confirmed']);
  });
});

describe('sendBatches', () => {
  const batches = [['a'], ['b'], ['c']];
  it('нормальный путь: подписи по порядку, каждый батч один раз', async () => {
    const sent: string[][] = [];
    const r = await sendBatches(batches, async (x) => (sent.push(x), x.map((t) => `s-${t}`)));
    expect(r).toEqual({ sigs: ['s-a', 's-b', 's-c'] });
    expect(sent).toEqual(batches);
  });
  it('пустой ответ без ошибки во 2-м батче: 1 подпись, третий не отправляется, повторов нет', async () => {
    const sent: string[][] = [];
    const r = await sendBatches(batches, async (x) => (sent.push(x), x[0] === 'a' ? ['s-a'] : []));
    expect(r).toEqual({ sigs: ['s-a'] });
    expect(sent).toEqual([['a'], ['b']]);
  });
  it('ошибка во 2-м батче: подписи первого и ошибка', async () => {
    const err = { code: -4 };
    const sent: string[][] = [];
    const r = await sendBatches(batches, async (x) => { sent.push(x); if (x[0] === 'b') throw err; return ['s-a']; });
    expect(r).toEqual({ sigs: ['s-a'], error: err });
    expect(sent).toEqual([['a'], ['b']]);
  });
  it('ответ длиннее батча: бросает too many signatures, следующий батч не отправлен', async () => {
    const sent: string[][] = [];
    await expect(sendBatches(batches, async (x) => (sent.push(x), ['s1', 's2']))).rejects.toThrow('too many signatures');
    expect(sent).toEqual([['a']]);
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
  it.each(['Timed out waiting for response', 'EUNSPECIFIED', 'Failed to end session'])('mwa %s без подписей: unknown (не бросок), Buy заблокирован', async (code) => {
    const c = spy();
    const r = await settleSign('mwa', b, [], { code }, c.fn);
    expect(r).toMatchObject({ unknown: true, confirms: [] });
    expect(outcomeKey(r, 'trade')).toBe('trade.pending');
    expect(canResetOutcome(r)).toBe(false);
  });
  it('mwa: подписей меньше, чем транзакций, без ошибки — unknown, не partial, Buy заблокирован (A-63)', async () => {
    for (const sigs of [['s1'], []]) {
      const r = await settleSign('mwa', b, sigs, undefined, spy().fn);
      expect(r).toMatchObject({ unknown: true, partial: false });
      expect(outcomeKey(r, 'trade')).toBe('trade.pending');
      expect(canResetOutcome(r)).toBe(false);
    }
  });
  it('seeker: неполный ответ без ошибки — по-прежнему partial', async () => {
    expect(await settleSign('seeker', b, ['s1'], undefined, spy().fn)).toMatchObject({ unknown: false, partial: true });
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

describe('canResetOutcome / isPendingOutcome (A-60: итог с неясным статусом не стираем)', () => {
  const net = async () => { throw new Error('net'); };
  const err4xx = async () => { throw new ApiClientError('x', 'm', 400); };
  const cases: [string, Promise<Awaited<ReturnType<typeof settleSign>>>, boolean][] = [
    ['done', settleSign('mwa', b, ['s1', 's2'], undefined, spy().fn), true],
    ['failed без unknown', settleSign('mwa', b, ['s1', 's2'], undefined, spy('failed').fn), true],
    ['partial с confirmed', settleSign('seeker', b, ['s1'], { code: 'request-declined' }, spy().fn), true],
    ['seeker: arm declined, txConfirm упал по сети', settleSign('seeker', b, ['s1'], { code: 'request-declined' }, net), false],
    ['mwa -4 после failed buy', settleSign('mwa', b, ['s1'], { code: -4 }, spy('failed').fn), false],
    ['mwa -4 без подписей', settleSign('mwa', b, [], { code: -4 }, net), false],
    ['txConfirm 4xx -> unconfirmed', settleSign('mwa', b, ['s1', 's2'], undefined, err4xx), false],
  ];
  it.each(cases)('%s', async (_n, p, can) => {
    const r = await p;
    expect(canResetOutcome(r)).toBe(can);
    expect(isPendingOutcome(r)).toBe(!can);
  });
  it('нет итога — можно', () => expect(canResetOutcome(undefined)).toBe(true));
});

describe('notifySafe', () => {
  it('колбэк вызван ровно раз с res', () => {
    const cb = vi.fn();
    notifySafe(cb, { a: 1 });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith({ a: 1 });
  });
  it('бросающий колбэк итог не меняет: retryAndNotify резолвится тем же res', async () => {
    const prev = { signatures: ['s1'], unknown: false, partial: false, confirms: ['unconfirmed'] as Confirm[] };
    const res = await retryAndNotify(b, prev, spy().fn, () => { throw new Error('mmkv'); });
    expect(res.confirms).toEqual(['confirmed']);
  });
});

describe('retryAndNotify / watchSession', () => {
  const rej = async () => { throw new ApiClientError('unauthorized', 'm', 401); };
  it('onRetried — ровно раз с новым итогом; confirm только для нефинальных', async () => {
    const prev = { signatures: ['s1', 's2'], unknown: false, partial: false, confirms: ['confirmed', 'unconfirmed'] as Confirm[] };
    const c = spy();
    const seen: unknown[] = [];
    const res = await retryAndNotify(b, prev, c.fn, (r) => seen.push(r));
    expect(seen).toEqual([res]);
    expect(res.confirms).toEqual(['confirmed', 'confirmed']);
    expect(c.seen).toEqual(['s2:arm']);
  });
  it('повтор не шлёт транзакцию: confirm — единственный вызов, без onRetried тоже работает', async () => {
    const prev = await settleSign('mwa', b, ['s1'], undefined, rej);
    const c = spy();
    await expect(retryAndNotify(b, prev, c.fn)).resolves.toMatchObject({ confirms: ['confirmed'] });
    expect(c.seen).toEqual(['s1:buy']);
  });
  it('session_expired -> onExpired и итог unconfirmed', async () => {
    const onExpired = vi.fn();
    const r = await settleSign('mwa', b, ['s1'], undefined, watchSession(async () => { throw new ApiClientError(SESSION_EXPIRED, 'm', 401); }, onExpired));
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(r.confirms).toEqual(['unconfirmed']);
  });
  it.each([[401, 'unauthorized'], [503, 'http_error']])('%i без session_expired -> onExpired не вызван', async (status, code) => {
    const onExpired = vi.fn();
    await settleSign('mwa', b, ['s1'], undefined, watchSession(async () => { throw new ApiClientError(code, 'm', status); }, onExpired));
    expect(onExpired).not.toHaveBeenCalled();
  });
});

describe('fill из txConfirm (ADR-0024)', () => {
  const fill = { outUi: 98, priceUsd: 0.26 };
  it('settleSign берёт fill подтверждённой покупки; без fill — undefined', async () => {
    const withFill = async (p: { purpose: string }) => ({ status: 'confirmed' as const, fill: p.purpose === 'buy' ? fill : null });
    expect((await settleSign('mwa', b, ['s1', 's2'], undefined, withFill as never)).fill).toEqual(fill);
    expect((await settleSign('mwa', b, ['s1'], undefined, (async () => ({ status: 'confirmed' as const })) as never)).fill).toBeUndefined();
  });
  it('fill на любую цель: покупка pending, взвод confirmed с fill — fill не берём', async () => {
    const c = async (p: { purpose: string }) => ({ status: p.purpose === 'buy' ? ('pending' as const) : ('confirmed' as const), fill });
    expect((await settleSign('mwa', b, ['s1', 's2'], undefined, c as never)).fill).toBeUndefined();
  });
  it('retryConfirm: покупка подтвердилась при повторе — fill из ответа', async () => {
    const prev: Parameters<typeof retryConfirm>[1] = { signatures: ['s1', 's2'], confirms: ['unknown', 'confirmed'], unknown: false, partial: false };
    expect((await retryConfirm(b, prev, (async () => ({ status: 'confirmed' as const, fill })) as never)).fill).toEqual(fill);
  });
  it('retryConfirm: покупка уже confirmed — повтор только arm, прежний fill остаётся', async () => {
    const seen: string[] = [];
    const prev: Parameters<typeof retryConfirm>[1] = { signatures: ['s1', 's2'], confirms: ['confirmed', 'unknown'], unknown: false, partial: false, fill };
    const r = await retryConfirm(b, prev, (async (p: { purpose: string }) => (seen.push(p.purpose), { status: 'confirmed' as const, fill: { outUi: 1, priceUsd: null } })) as never);
    expect(seen).toEqual(['arm']);
    expect(r.fill).toEqual(fill);
  });
  it('fill не берём у непринятой покупки', async () => {
    expect((await settleSign('mwa', b, ['s1'], undefined, (async () => ({ status: 'failed' as const, fill })) as never)).fill).toBeUndefined();
  });
});
