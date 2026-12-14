import { TradeQuoteResponse } from '@scry/shared';
import ok from '@scry/shared/fixtures/tradeQuote.json';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, SESSION_EXPIRED } from '../../../lib/api/client';
import { canResetOutcome, isPendingOutcome, type Confirm, confirmKnown, retryConfirm, needsRetry, settleSign, outcomeKey, pairSignatures, planBatches, sendBatches, notifySafe, retryAndNotify, watchSession } from './sign-bundle';
import { classifyWalletError, isStatusUnknownFor, isTooManyPayloads } from './wallet-error';

const okQ = TradeQuoteResponse.parse(ok);

describe('isStatusUnknownFor', () => {
  it('mwa: -4 and errors after invoke', () => {
    for (const code of ['Timed out waiting for response', 'EUNSPECIFIED', 'Failed to end session']) expect(isStatusUnknownFor('mwa', { code })).toBe(true);
    expect(isStatusUnknownFor('mwa', { code: -4 })).toBe(true);
    expect(isStatusUnknownFor('mwa', { code: 'wallet-error' })).toBe(false);
    expect(isStatusUnknownFor('mwa', { code: -3 })).toBe(false);
  });
  it('seeker: a user decline is not unknown, any other error is (double-purchase guard)', () => {
    for (const code of ['cancelled', 'authorization-declined', 'request-declined']) expect(isStatusUnknownFor('seeker', { code })).toBe(false);
    for (const code of ['wallet-error', 'session-closed', 'association-failed', 'not-configured']) expect(isStatusUnknownFor('seeker', { code })).toBe(true);
    expect(isStatusUnknownFor('seeker', new Error('boom'))).toBe(true);
  });
});

describe('planBatches', () => {
  it('[buy, arm] in one batch when max>=2, otherwise one by one', () => {
    expect(planBatches(['buy', 'arm'], 2)).toEqual([['buy', 'arm']]);
    expect(planBatches(['buy', 'arm'], 1)).toEqual([['buy'], ['arm']]);
    expect(planBatches(['buy', 'arm'], 0)).toEqual([['buy'], ['arm']]);
  });
});

describe('MWA errors', () => {
  it('numeric codes', () => {
    expect(isTooManyPayloads({ code: -5 })).toBe(true);
    expect(isTooManyPayloads({ code: 'ERROR_TOO_MANY_PAYLOADS' })).toBe(false);
    expect(isTooManyPayloads(new Error('x'))).toBe(false);
    expect(classifyWalletError({ code: -3 })).toBe('declined');
    expect(classifyWalletError({ code: -1 })).toBe('declined');
    expect(classifyWalletError({ code: 'request-declined' })).toBe('declined');
    expect(classifyWalletError({ code: -4 })).not.toBe('declined');
  });
  it('NOT_SUBMITTED (-4) is status unknown', () => {
    expect(classifyWalletError({ code: -4 })).toBe('status-unknown');
    expect(classifyWalletError({ code: -3 })).not.toBe('status-unknown');
  });
});

describe('pairSignatures', () => {
  it('by index, a prefix is allowed', () => {
    expect(pairSignatures(okQ.bundle!, ['s1', 's2']).map((p) => p.purpose)).toEqual(['buy', 'arm']);
    expect(pairSignatures(okQ.bundle!, ['s1']).map((p) => p.purpose)).toEqual(['buy']);
    expect(() => pairSignatures(okQ.bundle!, ['a', 'b', 'c'])).toThrow();
  });
});

describe('outcomeKey', () => {
  it('priority: failed, unknown, partial, pending, done', () => {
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
  it('a txConfirm error is unknown, not failed', async () => {
    expect(await confirmKnown(b, ['s1'], async () => { throw new Error('net'); })).toEqual(['unknown']);
  });
  it('network/5xx/status 0 -> unknown (pending)', async () => {
    for (const e of [new TypeError('Network request failed'), new ApiClientError('x', 'm', 503), new ApiClientError('x', 'm', 0)])
      expect(await confirmKnown(b, ['s1'], async () => { throw e; })).toEqual(['unknown']);
  });
  it.each([400, 401])('ApiClientError %i -> unconfirmed', async (st) => {
    expect(await confirmKnown(b, ['s1'], async () => { throw new ApiClientError('x', 'm', st); })).toEqual(['unconfirmed']);
  });
});

describe('unconfirmed and retry', () => {
  const rej = async () => { throw new ApiClientError('unauthorized', 'm', 401); };
  it('outcomeKey: unconfirmed, but failed wins', () => {
    expect(outcomeKey({ unknown: false, partial: false, confirms: ['unconfirmed'] }, 'guard')).toBe('sign.unconfirmed');
    expect(outcomeKey({ unknown: false, partial: false, confirms: ['failed', 'unconfirmed'] }, 'guard')).toBe('guard.failed');
    expect(needsRetry({ unknown: false, partial: false, confirms: ['failed', 'unconfirmed'] })).toBe(false);
  });
  it('retry calls only txConfirm for the known signatures; success -> done', async () => {
    const r = await settleSign('mwa', b, ['s1', 's2'], undefined, rej);
    expect(needsRetry(r)).toBe(true);
    const c = spy();
    const r2 = await retryConfirm(b, r, c.fn);
    expect(c.seen).toEqual(['s1:buy', 's2:arm']);
    expect(outcomeKey(r2, 'trade')).toBe('trade.done');
    expect(needsRetry(r2)).toBe(false);
  });
  it('retry leaves an already confirmed one alone; 401 again -> unconfirmed', async () => {
    const c = spy();
    const confirms: Confirm[] = ['confirmed', 'unconfirmed'];
    const r = await retryConfirm(b, { signatures: ['s1', 's2'], unknown: false, partial: false, confirms }, async (p) => {
      c.seen.push(p.signature);
      return rej();
    });
    expect(c.seen).toEqual(['s2']);
    expect(r.confirms).toEqual(['confirmed', 'unconfirmed']);
  });
  it('a second retry from the shown outcome does not roll back confirmed and does not call confirmed/failed', async () => {
    const c = spy();
    const r1 = await retryConfirm(b, { signatures: ['s1', 's2'], unknown: false, partial: false, confirms: ['failed', 'unknown'] as Confirm[] }, c.fn);
    expect(c.seen).toEqual(['s2:arm']);
    const r2 = await retryConfirm(b, r1, rej);
    expect(r2.confirms).toEqual(['failed', 'confirmed']);
  });
});

describe('sendBatches', () => {
  const batches = [['a'], ['b'], ['c']];
  it('happy path: signatures in order, each batch once', async () => {
    const sent: string[][] = [];
    const r = await sendBatches(batches, async (x) => (sent.push(x), x.map((t) => `s-${t}`)));
    expect(r).toEqual({ sigs: ['s-a', 's-b', 's-c'] });
    expect(sent).toEqual(batches);
  });
  it('empty reply without an error in the 2nd batch: 1 signature, the third is not sent, no retries', async () => {
    const sent: string[][] = [];
    const r = await sendBatches(batches, async (x) => (sent.push(x), x[0] === 'a' ? ['s-a'] : []));
    expect(r).toEqual({ sigs: ['s-a'] });
    expect(sent).toEqual([['a'], ['b']]);
  });
  it('error in the 2nd batch: the first batch signatures and the error', async () => {
    const err = { code: -4 };
    const sent: string[][] = [];
    const r = await sendBatches(batches, async (x) => { sent.push(x); if (x[0] === 'b') throw err; return ['s-a']; });
    expect(r).toEqual({ sigs: ['s-a'], error: err });
    expect(sent).toEqual([['a'], ['b']]);
  });
  it('reply longer than the batch: throws too many signatures, the next batch is not sent', async () => {
    const sent: string[][] = [];
    await expect(sendBatches(batches, async (x) => (sent.push(x), ['s1', 's2']))).rejects.toThrow('too many signatures');
    expect(sent).toEqual([['a']]);
  });
});

describe('settleSign (A-60)', () => {
  it.each([
    ['mwa', { code: -4 }],
    ['seeker', { code: 'wallet-error' }],
  ] as const)('%s: status unknown after [s1] — confirm only s1:buy, unknown, not partial', async (path, err) => {
    const c = spy();
    const r = await settleSign(path, b, ['s1'], err, c.fn);
    expect(c.seen).toEqual(['s1:buy']);
    expect(r).toMatchObject({ unknown: true, partial: false, confirms: ['confirmed'], walletError: undefined });
    expect(outcomeKey(r, 'trade')).toBe('trade.pending');
  });
  it.each(['request-declined', 'cancelled'])('seeker %s after [s1]: confirm buy, partial, walletError (Arm now)', async (code) => {
    const c = spy();
    const err = { code };
    const r = await settleSign('seeker', b, ['s1'], err, c.fn);
    expect(c.seen).toEqual(['s1:buy']);
    expect(r).toMatchObject({ unknown: false, partial: true, walletError: err });
    expect(outcomeKey(r, 'trade')).toBe('trade.partial');
  });
  it('decline -3 without signatures: throws, confirm is not called', async () => {
    const c = spy();
    const err = { code: -3 };
    await expect(settleSign('mwa', b, [], err, c.fn)).rejects.toBe(err);
    expect(c.seen).toEqual([]);
  });
  it('-4 without signatures: unknown, zero calls', async () => {
    const c = spy();
    const r = await settleSign('mwa', b, [], { code: -4 }, c.fn);
    expect(c.seen).toEqual([]);
    expect(r).toMatchObject({ unknown: true, partial: false, confirms: [] });
  });
  it.each(['Timed out waiting for response', 'EUNSPECIFIED', 'Failed to end session'])('mwa %s without signatures: unknown (no throw), Buy locked', async (code) => {
    const c = spy();
    const r = await settleSign('mwa', b, [], { code }, c.fn);
    expect(r).toMatchObject({ unknown: true, confirms: [] });
    expect(outcomeKey(r, 'trade')).toBe('trade.pending');
    expect(canResetOutcome(r)).toBe(false);
  });
  it('mwa: fewer signatures than transactions, no error — unknown, not partial, Buy locked', async () => {
    for (const sigs of [['s1'], []]) {
      const r = await settleSign('mwa', b, sigs, undefined, spy().fn);
      expect(r).toMatchObject({ unknown: true, partial: false });
      expect(outcomeKey(r, 'trade')).toBe('trade.pending');
      expect(canResetOutcome(r)).toBe(false);
    }
  });
  it('seeker: an incomplete reply without an error is still partial', async () => {
    expect(await settleSign('seeker', b, ['s1'], undefined, spy().fn)).toMatchObject({ unknown: false, partial: true });
  });
  it('full success: done', async () => {
    const r = await settleSign('mwa', b, ['s1', 's2'], undefined, confirmed);
    expect(r).toMatchObject({ unknown: false, partial: false, confirms: ['confirmed', 'confirmed'] });
    expect(outcomeKey(r, 'trade')).toBe('trade.done');
  });
  it('a known buy failure beats unknown', async () => {
    const r = await settleSign('seeker', b, ['s1'], { code: 'wallet-error' }, spy('failed').fn);
    expect(r.unknown).toBe(true);
    expect(outcomeKey(r, 'trade')).toBe('trade.failed');
  });
});

describe('canResetOutcome / isPendingOutcome (an outcome with an unclear status is not erased)', () => {
  const net = async () => { throw new Error('net'); };
  const err4xx = async () => { throw new ApiClientError('x', 'm', 400); };
  const cases: [string, Promise<Awaited<ReturnType<typeof settleSign>>>, boolean][] = [
    ['done', settleSign('mwa', b, ['s1', 's2'], undefined, spy().fn), true],
    ['failed without unknown', settleSign('mwa', b, ['s1', 's2'], undefined, spy('failed').fn), true],
    ['partial with confirmed', settleSign('seeker', b, ['s1'], { code: 'request-declined' }, spy().fn), true],
    ['seeker: arm declined, txConfirm failed on the network', settleSign('seeker', b, ['s1'], { code: 'request-declined' }, net), false],
    ['mwa -4 after failed buy', settleSign('mwa', b, ['s1'], { code: -4 }, spy('failed').fn), false],
    ['mwa -4 without signatures', settleSign('mwa', b, [], { code: -4 }, net), false],
    ['txConfirm 4xx -> unconfirmed', settleSign('mwa', b, ['s1', 's2'], undefined, err4xx), false],
  ];
  it.each(cases)('%s', async (_n, p, can) => {
    const r = await p;
    expect(canResetOutcome(r)).toBe(can);
    expect(isPendingOutcome(r)).toBe(!can);
  });
  it('no outcome — can reset', () => expect(canResetOutcome(undefined)).toBe(true));
});

describe('notifySafe', () => {
  it('callback called exactly once with res', () => {
    const cb = vi.fn();
    notifySafe(cb, { a: 1 });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith({ a: 1 });
  });
  it('a throwing callback does not change the outcome: retryAndNotify resolves with the same res', async () => {
    const prev = { signatures: ['s1'], unknown: false, partial: false, confirms: ['unconfirmed'] as Confirm[] };
    const res = await retryAndNotify(b, prev, spy().fn, () => { throw new Error('mmkv'); });
    expect(res.confirms).toEqual(['confirmed']);
  });
});

describe('retryAndNotify / watchSession', () => {
  const rej = async () => { throw new ApiClientError('unauthorized', 'm', 401); };
  it('onRetried — exactly once with the new outcome; confirm only for non-final', async () => {
    const prev = { signatures: ['s1', 's2'], unknown: false, partial: false, confirms: ['confirmed', 'unconfirmed'] as Confirm[] };
    const c = spy();
    const seen: unknown[] = [];
    const res = await retryAndNotify(b, prev, c.fn, (r) => seen.push(r));
    expect(seen).toEqual([res]);
    expect(res.confirms).toEqual(['confirmed', 'confirmed']);
    expect(c.seen).toEqual(['s2:arm']);
  });
  it('retry does not send a transaction: confirm is the only call, works without onRetried too', async () => {
    const prev = await settleSign('mwa', b, ['s1'], undefined, rej);
    const c = spy();
    await expect(retryAndNotify(b, prev, c.fn)).resolves.toMatchObject({ confirms: ['confirmed'] });
    expect(c.seen).toEqual(['s1:buy']);
  });
  it('session_expired -> onExpired and outcome unconfirmed', async () => {
    const onExpired = vi.fn();
    const r = await settleSign('mwa', b, ['s1'], undefined, watchSession(async () => { throw new ApiClientError(SESSION_EXPIRED, 'm', 401); }, onExpired));
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(r.confirms).toEqual(['unconfirmed']);
  });
  it.each([[401, 'unauthorized'], [503, 'http_error']])('%i without session_expired -> onExpired is not called', async (status, code) => {
    const onExpired = vi.fn();
    await settleSign('mwa', b, ['s1'], undefined, watchSession(async () => { throw new ApiClientError(code, 'm', status); }, onExpired));
    expect(onExpired).not.toHaveBeenCalled();
  });
});

describe('fill from txConfirm (ADR-0024)', () => {
  const fill = { outUi: 98, priceUsd: 0.26 };
  it('settleSign takes the fill of a confirmed buy; without a fill — undefined', async () => {
    const withFill = async (p: { purpose: string }) => ({ status: 'confirmed' as const, fill: p.purpose === 'buy' ? fill : null });
    expect((await settleSign('mwa', b, ['s1', 's2'], undefined, withFill as never)).fill).toEqual(fill);
    expect((await settleSign('mwa', b, ['s1'], undefined, (async () => ({ status: 'confirmed' as const })) as never)).fill).toBeUndefined();
  });
  it('fill for any target: buy pending, arm confirmed with a fill — the fill is not taken', async () => {
    const c = async (p: { purpose: string }) => ({ status: p.purpose === 'buy' ? ('pending' as const) : ('confirmed' as const), fill });
    expect((await settleSign('mwa', b, ['s1', 's2'], undefined, c as never)).fill).toBeUndefined();
  });
  it('retryConfirm: the buy got confirmed on retry — fill from the reply', async () => {
    const prev: Parameters<typeof retryConfirm>[1] = { signatures: ['s1', 's2'], confirms: ['unknown', 'confirmed'], unknown: false, partial: false };
    expect((await retryConfirm(b, prev, (async () => ({ status: 'confirmed' as const, fill })) as never)).fill).toEqual(fill);
  });
  it('retryConfirm: the buy is already confirmed — the retry is only for arm, the previous fill stays', async () => {
    const seen: string[] = [];
    const prev: Parameters<typeof retryConfirm>[1] = { signatures: ['s1', 's2'], confirms: ['confirmed', 'unknown'], unknown: false, partial: false, fill };
    const r = await retryConfirm(b, prev, (async (p: { purpose: string }) => (seen.push(p.purpose), { status: 'confirmed' as const, fill: { outUi: 1, priceUsd: null } })) as never);
    expect(seen).toEqual(['arm']);
    expect(r.fill).toEqual(fill);
  });
  it('fill is not taken from a non-accepted buy', async () => {
    expect((await settleSign('mwa', b, ['s1'], undefined, (async () => ({ status: 'failed' as const, fill })) as never)).fill).toBeUndefined();
  });
});
