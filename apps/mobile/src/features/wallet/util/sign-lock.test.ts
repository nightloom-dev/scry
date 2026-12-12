import { describe, expect, it } from 'vitest';

import { activeLock, LOCK_TTL_MS, nextLock, signLockKey } from './sign-lock';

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
    expect(nextLock(l, out(['unknown']), 100 + LOCK_TTL_MS)?.at).toBe(100 + LOCK_TTL_MS);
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
});
