import { describe, expect, it } from 'vitest';
import { signErrorView } from './sign-error-view';

describe('signErrorView', () => {
  it('отмена — тишина', () => expect(signErrorView({ code: 'cancelled' })).toBeNull());
  it('отказ (MWA -3, Seeker request-declined) — нейтрально', () => {
    for (const code of [-3, 'request-declined']) expect(signErrorView({ code })).toEqual({ tone: 'muted', key: 'trade.declined' });
  });
  it('свой текст и ключ (receipt WRONG_CLUSTER)', () => {
    expect(signErrorView(new Error('receipt.wrong_cluster'), 'receipt.failed_msg', 'Wrong cluster')).toEqual({
      tone: 'error', key: 'receipt.failed_msg', params: { msg: 'Wrong cluster' },
    });
  });
  it('обычная ошибка — trade.failed_msg с текстом ошибки', () => {
    expect(signErrorView(new Error('boom'))).toEqual({ tone: 'error', key: 'trade.failed_msg', params: { msg: 'boom' } });
  });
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
