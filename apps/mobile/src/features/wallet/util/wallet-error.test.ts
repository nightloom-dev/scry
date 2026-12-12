import { describe, expect, it } from 'vitest';
import { classifyWalletError, isWalletCanceled, isWalletFailure } from './wallet-error';

describe('isWalletCanceled', () => {
  it('по code ошибки MWA, не по тексту', () => {
    expect(isWalletCanceled({ code: 'ERROR_ASSOCIATION_CANCELLED' })).toBe(true);
    expect(isWalletCanceled({ code: 'Session not established: Local association cancelled by user', message: 'x' })).toBe(true);
    expect(isWalletCanceled(Object.assign(new Error('Local association cancelled by user'), { code: 'ERROR_X' }))).toBe(false);
    expect(isWalletCanceled({ code: 'cancelled' })).toBe(true);
    expect(isWalletCanceled({ code: 'authorization-declined' })).toBe(true);
    expect(isWalletCanceled({ code: 'wallet-error' })).toBe(false);
    expect(isWalletCanceled(null)).toBe(false);
  });
});

describe('classifyWalletError', () => {
  it('MWA: числовые и строковые коды', () => {
    const k = (code: unknown) => classifyWalletError({ code });
    expect(k('ERROR_ASSOCIATION_CANCELLED')).toBe('cancelled');
    for (const c of [-1, -3]) expect(k(c)).toBe('declined');
    expect(k(-4)).toBe('status-unknown');
    expect(k(-5)).toBe('too-many');
    expect(k('ERROR_TOO_MANY_PAYLOADS')).toBe('error');
    expect(k('wallet-error')).toBe('error');
    expect(classifyWalletError(new Error('x'))).toBe('error');
    expect(classifyWalletError(null)).toBe('error');
  });
  it('Seeker Connect (A-60): всё, кроме отмены/отказа, — статус неизвестен', () => {
    const k = (code: unknown) => classifyWalletError({ code }, 'seeker');
    for (const c of ['cancelled', 'authorization-declined']) expect(k(c)).toBe('cancelled');
    expect(k('request-declined')).toBe('declined');
    for (const c of ['wallet-error', 'session-closed', 'association-failed', 'not-configured', -4, -5]) expect(k(c)).toBe('status-unknown');
    expect(classifyWalletError(new Error('boom'), 'seeker')).toBe('status-unknown');
  });
  it('isWalletFailure: не отмена и не отказ', () => {
    expect(isWalletFailure({ code: 'cancelled' })).toBe(false);
    expect(isWalletFailure({ code: -3 })).toBe(false);
    expect(isWalletFailure({ code: -4 })).toBe(true);
    expect(isWalletFailure(new Error('x'))).toBe(true);
  });
});
