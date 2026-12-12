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
  it('-4 и -5 — error', () => {
    for (const code of [-4, -5]) expect(signErrorView({ code, message: 'm' })?.tone).toBe('error');
  });
});
