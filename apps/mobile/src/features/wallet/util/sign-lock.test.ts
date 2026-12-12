import { describe, expect, it } from 'vitest';

import { activeLock, beginLock, LOCK_TTL_MS, nextLock, releasesOnError, signLockKey } from './sign-lock';

const out = (confirms: ('confirmed' | 'failed' | 'unknown' | 'unconfirmed')[], unknown = false) => ({ signatures: ['s1'], confirms, partial: false, unknown });

describe('sign-lock (A-60)', () => {
  it('ставится при неясном исходе: unknown, unconfirmed, ошибка кошелька «неизвестно»', () => {
    for (const o of [out(['unknown']), out(['unconfirmed']), out([], true)]) expect(nextLock(undefined, o, 100)).toEqual({ signatures: ['s1'], at: 100 });
  });
  it('снимается по confirmed/failed, в том числе после ручного повтора', () => {
    const l = { signatures: ['s1'], at: 100 };
    expect(nextLock(l, out(['confirmed']), 200)).toBeUndefined();
    expect(nextLock(l, out(['failed']), 200)).toBeUndefined();
  });
  it('без итога замок не трогаем (новое монтирование)', () => {
    const l = { signatures: ['s1'], at: 100 };
    expect(nextLock(l, undefined, 200)).toBe(l);
    expect(nextLock(undefined, undefined, 200)).toBeUndefined();
  });
  it('повторный pending не продлевает срок; после TTL начинается новый', () => {
    const l = { signatures: ['s1'], at: 100 };
    expect(nextLock(l, out(['unknown']), 5000)?.at).toBe(100);
    expect(nextLock(l, { ...out(['unknown']), signatures: ['s2'] }, 100 + LOCK_TTL_MS)?.at).toBe(100 + LOCK_TTL_MS);
  });
  it('истекает ровно по LOCK_TTL_MS', () => {
    const l = { signatures: ['s1'], at: 100 };
    expect(activeLock(l, 100 + LOCK_TTL_MS - 1)).toBe(l);
    expect(activeLock(l, 100 + LOCK_TTL_MS)).toBeUndefined();
    expect(activeLock(undefined, 0)).toBeUndefined();
  });
  it('другой mint или кластер — другой ключ', () => {
    expect(signLockKey('devnet', 'A')).not.toEqual(signLockKey('devnet', 'B'));
    expect(signLockKey('devnet', 'A')).not.toEqual(signLockKey('mainnet', 'A'));
  });
  it('begin: временный замок до итога; итог заменяет подписи и сохраняет срок', () => {
    const b = beginLock(100);
    expect(b).toEqual({ signatures: [], at: 100 });
    expect(activeLock(b, 100 + LOCK_TTL_MS - 1)).toBe(b);
    expect(nextLock(b, out(['unknown']), 5000)).toEqual({ signatures: ['s1'], at: 100 });
    expect(nextLock(b, out(['confirmed']), 5000)).toBeUndefined();
  });
  it('те же подписи после истечения — срок от первой отправки', () => {
    const l = { signatures: ['s1'], at: 100 };
    expect(nextLock(l, out(['unknown']), 100 + LOCK_TTL_MS + 5)?.at).toBe(100);
  });
  it('partial без неясных статусов — замка нет', () => {
    expect(nextLock(undefined, { signatures: ['s1'], confirms: ['confirmed'], partial: true, unknown: false }, 100)).toBeUndefined();
  });
});

describe('releasesOnError', () => {
  it.each([{ code: -3 }, { code: 'request-declined' }, { code: 'cancelled' }, { code: -5 }])('снимает: %j', (e) => expect(releasesOnError(e)).toBe(true));
  it('sent:false (ошибка до отправки) снимает, sent:true держит', () => {
    expect(releasesOnError({ code: 'X', sent: false })).toBe(true);
    expect(releasesOnError({ code: 'X', sent: true })).toBe(false);
  });
  it.each([{ code: 'Timed out waiting for response' }, { code: 'Failed to end session' }, { code: 'EUNSPECIFIED' }, new Error('too many signatures')])('держит: %j', (e) => expect(releasesOnError(e)).toBe(false));
  it('тег владельца переживает итог и не выдумывается', () => {
    const l = beginLock(100, 'ARMED');
    expect(l).toEqual({ signatures: [], at: 100, tag: 'ARMED' });
    expect(nextLock(l, out(['unknown']), 200)).toEqual({ signatures: ['s1'], at: 100, tag: 'ARMED' });
    expect(beginLock(100)).toEqual({ signatures: [], at: 100 });
  });
  it('замок с тегом после confirmed остаётся (снимет смена статуса или TTL), снимается только при failed у всех', () => {
    const l = beginLock(100, 'ARMED');
    expect(nextLock(l, out(['confirmed']), 200)).toBe(l);
    expect(nextLock(l, out(['confirmed', 'failed']), 200)).toBe(l);
    expect(nextLock(l, out(['failed', 'failed']), 200)).toBeUndefined();
    expect(nextLock({ signatures: ['s1'], at: 100 }, out(['confirmed']), 200)).toBeUndefined();
  });
});
