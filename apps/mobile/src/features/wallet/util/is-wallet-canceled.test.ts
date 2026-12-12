import { describe, expect, it } from 'vitest';
import { isWalletCanceled } from './is-wallet-canceled';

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
