import { describe, expect, it } from 'vitest';
import { getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { withSent } from './wallet-error';
import { t } from '../../../lib/i18n';
import { prepErrorText, signErrorKey, signErrorView } from './sign-error-view';

// The error from a real bug: a three-byte mock tx does not decode (SolanaError 8078001).
const decodeError = () => { try { getTransactionDecoder().decode(getBase64Encoder().encode('AQAB')); } catch (e) { return e; } throw new Error('decode must fail'); };

describe('signErrorView', () => {
  it('no error — nothing', () => expect(signErrorView(null)).toBeNull());
  it('cancel — silence', () => expect(signErrorView({ code: 'cancelled' })).toBeNull());
  it('decline (MWA -3, Seeker request-declined) — neutral', () => {
    for (const code of [-3, 'request-declined']) expect(signErrorView({ code })).toEqual({ tone: 'muted', key: 'trade.declined' });
  });
  it('custom key and message (receipt WRONG_CLUSTER)', () => {
    expect(signErrorView(new Error('x'), 'receipt.failed_msg')).toEqual({ tone: 'error', key: 'receipt.failed_msg', params: { msg: t('sign.failed_generic') } });
    expect(signErrorView(new Error('receipt.wrong_cluster'), 'receipt.failed_msg', 'Wrong cluster')).toEqual({
      tone: 'error', key: 'receipt.failed_msg', params: { msg: 'Wrong cluster' },
    });
  });
  it('ordinary error — generic key, raw text not in the UI', () => {
    expect(signErrorView(new Error('boom'))).toEqual({ tone: 'error', key: 'sign.failed_generic' });
  });
  it('SolanaError on build/decode (8078001) — the prepare key, and on Seeker not "sent"', () => {
    const e = decodeError();
    expect(signErrorKey(e)).toBe('sign.prepare_failed');
    expect(signErrorView(e)).toEqual({ tone: 'error', key: 'sign.prepare_failed' });
    expect(signErrorView(withSent(e, false), undefined, undefined, 'seeker')).toEqual({ tone: 'error', key: 'sign.prepare_failed' });
  });
  it('wallet decline — its own text, not the generic one', () => expect(signErrorView({ code: -3 })?.key).toBe('trade.declined'));
  it('-5 — error', () => expect(signErrorView({ code: -5, message: 'm' })?.tone).toBe('error'));
  it('path: Seeker — any non-cancel/decline error = pending; MWA — error', () => {
    expect(signErrorView({ code: 'wallet-error', message: 'm' }, undefined, undefined, 'seeker')).toEqual({ tone: 'muted', key: 'sign.pending' });
    expect(signErrorView({ code: 'wallet-error', message: 'm' })?.tone).toBe('error');
  });
  it('status unknown (-4) — pending, not "failed"', () => {
    for (const code of [-4, 'Timed out waiting for response', 'EUNSPECIFIED', 'Failed to end session']) {
      expect(signErrorView({ code, message: 'm' })).toEqual({ tone: 'muted', key: 'sign.pending' });
    }
  });
});

describe('prepErrorText', () => {
  it('prepare failure without an API code (network, wallet not connected) — "could not prepare", not "Transaction failed"', () => {
    for (const e of [new TypeError('Network request failed'), new Error('wallet not connected'), undefined]) {
      expect(prepErrorText(e)).toBe(t('sign.prepare_failed'));
      expect(prepErrorText(e)).not.toBe(t('sign.failed_generic'));
    }
  });
});
