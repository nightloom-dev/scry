import { describe, expect, it } from 'vitest';
import type { SeekerConnectErrorCode } from '@solana-mobile/seeker-connect-react-native';
import { classifyWalletError, isWalletCanceled, withSent, type WalletErrorKind } from './wallet-error';

describe('isWalletCanceled', () => {
  it('by the MWA error code, not by text', () => {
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
  it('MWA: numeric and string codes', () => {
    const k = (code: unknown) => classifyWalletError({ code });
    expect(k('ERROR_ASSOCIATION_CANCELLED')).toBe('cancelled');
    for (const c of [-1, -3]) expect(k(c)).toBe('declined');
    expect(k(-4)).toBe('status-unknown');
    expect(k(-5)).toBe('too-many');
    expect(k('ERROR_TOO_MANY_PAYLOADS')).toBe('error');
    expect(k('wallet-error')).toBe('error');
    for (const c of [-2, -100, 'ERROR_SESSION_CLOSED', 'ERROR_WALLET_NOT_FOUND', 'ERROR_SESSION_TIMEOUT']) expect(k(c)).toBe('error');
    expect(classifyWalletError(new Error('x'))).toBe('error');
    expect(classifyWalletError(null)).toBe('error');
  });
  it('MWA after invoke: response timeout, session drop, endSession failure — status unknown', () => {
    // kt = node_modules/@solana-mobile/mobile-wallet-adapter-protocol/android/.../SolanaMobileWalletAdapterModule.kt
    for (const code of ['Timed out waiting for response' /* kt:190 */, 'EUNSPECIFIED' /* kt:196 */, 'Failed to end session' /* kt:216,220 */]) {
      expect(classifyWalletError({ code })).toBe('status-unknown');
    }
    // before sending — not unknown
    for (const code of ['Timed out waiting for local association to be ready' /* kt:154 */, 'ERROR_WALLET_NOT_FOUND' /* kt:149 */]) {
      expect(classifyWalletError({ code })).toBe('error');
    }
  });
  it('Seeker Connect: everything except cancel/decline — status unknown', () => {
    // Every SDK code is listed explicitly: a new code breaks typecheck.
    const SEEKER = {
      cancelled: 'cancelled',
      'authorization-declined': 'cancelled',
      'request-declined': 'declined',
      'wallet-error': 'status-unknown',
      'session-closed': 'status-unknown',
      'association-failed': 'status-unknown',
      'not-configured': 'status-unknown',
      'no-wallet-found': 'status-unknown',
      'no-activity': 'status-unknown',
      'invalid-argument': 'status-unknown',
    } satisfies Record<SeekerConnectErrorCode, WalletErrorKind>;
    for (const [code, kind] of Object.entries(SEEKER)) expect(classifyWalletError({ code }, 'seeker')).toBe(kind);
    for (const code of [-4, -5]) expect(classifyWalletError({ code }, 'seeker')).toBe('status-unknown');
    expect(classifyWalletError(new Error('boom'), 'seeker')).toBe('status-unknown');
    expect(classifyWalletError(withSent(new Error('boom'), false), 'seeker')).toBe('error'); // error before the wallet
  });
});
