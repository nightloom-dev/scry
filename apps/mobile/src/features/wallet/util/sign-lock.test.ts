import { describe, expect, it } from 'vitest';

import { activeLock, beginLock, LOCK_TTL_MS, nextLock, releasesOnError, signLockKey } from './sign-lock';

const out = (confirms: ('confirmed' | 'failed' | 'unknown' | 'unconfirmed')[], unknown = false) => ({ signatures: ['s1'], confirms, partial: false, unknown });

describe('sign-lock (A-60)', () => {
  it('set on an unclear outcome: unknown, unconfirmed, wallet error "unknown"', () => {
    for (const o of [out(['unknown']), out(['unconfirmed']), out([], true)]) expect(nextLock(undefined, o, 100)).toEqual({ signatures: ['s1'], at: 100 });
  });
  it('released on confirmed/failed, including after a manual retry', () => {
    const l = { signatures: ['s1'], at: 100 };
    expect(nextLock(l, out(['confirmed']), 200)).toBeUndefined();
    expect(nextLock(l, out(['failed']), 200)).toBeUndefined();
  });
  it('with no outcome the lock is left alone (fresh mount)', () => {
    const l = { signatures: ['s1'], at: 100 };
    expect(nextLock(l, undefined, 200)).toBe(l);
    expect(nextLock(undefined, undefined, 200)).toBeUndefined();
  });
  it('a repeated pending does not extend the expiry; after the TTL a new one starts', () => {
    const l = { signatures: ['s1'], at: 100 };
    expect(nextLock(l, out(['unknown']), 5000)?.at).toBe(100);
    expect(nextLock(l, { ...out(['unknown']), signatures: ['s2'] }, 100 + LOCK_TTL_MS)?.at).toBe(100 + LOCK_TTL_MS);
  });
  it('expires exactly at LOCK_TTL_MS', () => {
    const l = { signatures: ['s1'], at: 100 };
    expect(activeLock(l, 100 + LOCK_TTL_MS - 1)).toBe(l);
    expect(activeLock(l, 100 + LOCK_TTL_MS)).toBeUndefined();
    expect(activeLock(undefined, 0)).toBeUndefined();
  });
  it('another mint or cluster — another key', () => {
    expect(signLockKey('devnet', 'A')).not.toEqual(signLockKey('devnet', 'B'));
    expect(signLockKey('devnet', 'A')).not.toEqual(signLockKey('mainnet', 'A'));
  });
  it('begin: a temporary lock until the outcome; the outcome replaces the signatures and keeps the expiry', () => {
    const b = beginLock(100);
    expect(b).toEqual({ signatures: [], at: 100 });
    expect(activeLock(b, 100 + LOCK_TTL_MS - 1)).toBe(b);
    expect(nextLock(b, out(['unknown']), 5000)).toEqual({ signatures: ['s1'], at: 100 });
    expect(nextLock(b, out(['confirmed']), 5000)).toBeUndefined();
  });
  it('the same signatures after expiry — the expiry counts from the first send', () => {
    const l = { signatures: ['s1'], at: 100 };
    expect(nextLock(l, out(['unknown']), 100 + LOCK_TTL_MS + 5)?.at).toBe(100);
  });
  it('partial without unclear statuses — no lock', () => {
    expect(nextLock(undefined, { signatures: ['s1'], confirms: ['confirmed'], partial: true, unknown: false }, 100)).toBeUndefined();
  });
});

describe('releasesOnError', () => {
  it.each([{ code: -3 }, { code: 'request-declined' }, { code: 'cancelled' }, { code: -5 }])('releases: %j', (e) => expect(releasesOnError(e)).toBe(true));
  it('sent:false (error before sending) releases, sent:true holds', () => {
    expect(releasesOnError({ code: 'X', sent: false })).toBe(true);
    expect(releasesOnError({ code: 'X', sent: true })).toBe(false);
  });
  it.each([{ code: 'Timed out waiting for response' }, { code: 'Failed to end session' }, { code: 'EUNSPECIFIED' }, new Error('too many signatures')])('holds: %j', (e) => expect(releasesOnError(e)).toBe(false));
  it('the owner tag survives the outcome and is not invented', () => {
    const l = beginLock(100, 'ARMED');
    expect(l).toEqual({ signatures: [], at: 100, tag: 'ARMED' });
    expect(nextLock(l, out(['unknown']), 200)).toEqual({ signatures: ['s1'], at: 100, tag: 'ARMED' });
    expect(beginLock(100)).toEqual({ signatures: [], at: 100 });
  });
  it('a tagged lock stays after confirmed (released by a status change or the TTL), released only when all failed', () => {
    const l = beginLock(100, 'ARMED');
    expect(nextLock(l, out(['confirmed']), 200)).toBe(l);
    expect(nextLock(l, out(['confirmed', 'failed']), 200)).toBe(l);
    expect(nextLock(l, out(['failed', 'failed']), 200)).toBeUndefined();
    expect(nextLock({ signatures: ['s1'], at: 100 }, out(['confirmed']), 200)).toBeUndefined();
  });
});
