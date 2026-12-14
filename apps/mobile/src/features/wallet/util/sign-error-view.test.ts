import { describe, expect, it } from 'vitest';
import { getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { withSent } from './wallet-error';
import { t } from '../../../lib/i18n';
import { connectErrorText, prepErrorText, signErrorKey, signErrorView } from './sign-error-view';
import { ApiClientError } from '../../../lib/api/client';

// Реальная ошибка баги: мок-tx из трёх байт не декодируется (SolanaError 8078001).
const decodeError = () => { try { getTransactionDecoder().decode(getBase64Encoder().encode('AQAB')); } catch (e) { return e; } throw new Error('decode must fail'); };

describe('signErrorView', () => {
  it('нет ошибки — ничего', () => expect(signErrorView(null)).toBeNull());
  it('отмена — тишина', () => expect(signErrorView({ code: 'cancelled' })).toBeNull());
  it('отказ (MWA -3, Seeker request-declined) — нейтрально', () => {
    for (const code of [-3, 'request-declined']) expect(signErrorView({ code })).toEqual({ tone: 'muted', key: 'trade.declined' });
  });
  it('свой текст и ключ (receipt WRONG_CLUSTER)', () => {
    expect(signErrorView(new Error('x'), 'receipt.failed_msg')).toEqual({ tone: 'error', key: 'receipt.failed_msg', params: { msg: t('sign.failed_generic') } });
    expect(signErrorView(new Error('receipt.wrong_cluster'), 'receipt.failed_msg', 'Wrong cluster')).toEqual({
      tone: 'error', key: 'receipt.failed_msg', params: { msg: 'Wrong cluster' },
    });
  });
  it('обычная ошибка — общий ключ, сырой текст не в UI', () => {
    expect(signErrorView(new Error('boom'))).toEqual({ tone: 'error', key: 'sign.failed_generic' });
  });
  it('SolanaError сборки/декодирования (8078001) — ключ подготовки, и на Seeker не «отправлено»', () => {
    const e = decodeError();
    expect(signErrorKey(e)).toBe('sign.prepare_failed');
    expect(signErrorView(e)).toEqual({ tone: 'error', key: 'sign.prepare_failed' });
    expect(signErrorView(withSent(e, false), undefined, undefined, 'seeker')).toEqual({ tone: 'error', key: 'sign.prepare_failed' });
  });
  it('отказ кошелька — отдельный текст, не общий', () => expect(signErrorView({ code: -3 })?.key).toBe('trade.declined'));
  it('-5 — error', () => expect(signErrorView({ code: -5, message: 'm' })?.tone).toBe('error'));
  it('path: Seeker — любая не-отмена/отказ ошибка = pending; MWA — error', () => {
    expect(signErrorView({ code: 'wallet-error', message: 'm' }, undefined, undefined, 'seeker')).toEqual({ tone: 'muted', key: 'sign.pending' });
    expect(signErrorView({ code: 'wallet-error', message: 'm' })?.tone).toBe('error');
  });
  it('статус неизвестен (-4, A-63) — pending, не «не удалось»', () => {
    for (const code of [-4, 'Timed out waiting for response', 'EUNSPECIFIED', 'Failed to end session']) {
      expect(signErrorView({ code, message: 'm' })).toEqual({ tone: 'muted', key: 'sign.pending' });
    }
  });
});

describe('prepErrorText', () => {
  it('сбой подготовки без кода API (сеть, кошелёк не подключён) — «не удалось подготовить», не «Transaction failed»', () => {
    for (const e of [new TypeError('Network request failed'), new Error('wallet not connected'), undefined]) {
      expect(prepErrorText(e)).toBe(t('sign.prepare_failed'));
      expect(prepErrorText(e)).not.toBe(t('sign.failed_generic'));
    }
  });
});

describe('connectErrorText', () => {
  it('API error keeps its mapped text, unmapped code gets the generic server line', () => {
    expect(connectErrorText(new ApiClientError('invalid_signature', 'raw', 401))).toBe(t('error.invalid_signature'));
    expect(connectErrorText(new ApiClientError('invalid_challenge', 'raw server text', 400))).toBe(t('error.server'));
  });
  it('no response from the server: network text', () => expect(connectErrorText(new TypeError('Network request failed'))).toBe(t('error.network')));
  it('wallet decline or any wallet error: nothing was sent, never a failed transaction', () => {
    for (const e of [{ code: -3 }, { code: 'request-declined' }, new Error('Timed out waiting for response'), 'boom']) {
      expect(connectErrorText(e)).toBe(t('wallet.connect_failed_body'));
    }
    expect(connectErrorText({ code: -3 })).not.toBe(t('sign.failed_generic'));
  });
});
