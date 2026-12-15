import { describe, expect, it } from 'vitest';
import { ApiClientError, TIMEOUT_MESSAGE } from './api/client';
import { t } from './i18n';
import { ellipsify, formatError, retryInText, formatHm, formatNum, formatPct, formatPrice, formatShortDate, formatUtcClock, formatUtcDate, formatUsd, isNetworkError, isTimeout, retryUnlessTimeout } from './format';

describe('formatting', () => {
  it('price: 4 significant digits', () => {
    expect(formatPrice(0.00042)).toBe('$0.00042');
    expect(formatPrice(1.23456)).toBe('$1.23');
    expect(formatPrice(97123.45)).toBe('$97,123.45');
    expect(formatPrice(null)).toBe('-');
  });
  it('amounts: 2 decimals, sign before $', () => {
    expect(formatUsd(-12.5)).toBe('\u2212$12.50');
    expect(formatUsd(1234)).toBe('$1,234.00');
    expect(formatUsd(1284.4, 0)).toBe('$1,284');
  });
});

describe('formatError: drill and rate limit', () => {
  it('rate_limited with Retry-After rounds minutes up; without it, a generic text', () => {
    expect(formatError(new ApiClientError('rate_limited', 'x', 429, 600))).toBe(t('error.rate_limited_in', { min: '10' }));
    expect(formatError(new ApiClientError('rate_limited', 'x', 429, 61))).toBe(t('error.rate_limited_in', { min: '2' }));
    expect(formatError(new ApiClientError('rate_limited', 'x', 429))).toBe(t('error.rate_limited'));
  });
  it('Retry-After over an hour rounds hours up', () => {
    expect(formatError(new ApiClientError('rate_limited', 'x', 429, 3600))).toBe(t('error.rate_limited_in', { min: '60' }));
    expect(formatError(new ApiClientError('rate_limited', 'x', 429, 3601))).toBe(t('error.rate_limited_in_h', { h: '2' }));
    expect(formatError(new ApiClientError('rate_limited', 'x', 429, 82800))).toBe(t('error.rate_limited_in_h', { h: '23' }));
    expect(retryInText(540)).toBe(t('error.rate_limited_in', { min: '9' }));
    expect(retryInText(7200)).toBe(t('error.rate_limited_in_h', { h: '2' }));
  });
  it('drill_unavailable and drill_not_armed have their own texts', () => {
    expect(formatError(new ApiClientError('drill_unavailable', 'x', 503))).toBe(t('error.drill_unavailable'));
    expect(formatError(new ApiClientError('drill_not_armed', 'x', 409))).toBe(t('error.drill_not_armed'));
  });
});

describe('formatPct', () => {
  it('plus sign only on positives', () => expect([formatPct(0.39), formatPct(-1), formatPct(0), formatPct(-96.4)]).toEqual(['+0.39%', '\u22121%', '0%', '\u221296.4%']));
  it('rounds to 2 decimals; a change that rounds to zero has no sign', () =>
    expect([formatPct(-4.352340038189729), formatPct(12.006), formatPct(0.001), formatPct(-0.004)]).toEqual(['\u22124.35%', '+12.01%', '0%', '0%']));
});

describe('formatHm / formatShortDate', () => {
  const d = new Date(2026, 11, 12, 9, 5);
  it('time without seconds and a short date by locale', () => {
    expect(formatHm(d)).toBe(d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    expect(formatHm(d)).toMatch(/9:05/);
    expect(formatShortDate(d)).toMatch(/12/);
  });
});

describe('formatNum', () => {
  it('up to 4 decimals', () => expect([formatNum(1520), formatNum(0.123456)]).toEqual(['1,520', '0.1235']));
});

describe('ellipsify', () => {
  it('shortens long values, leaves short ones', () => {
    expect(ellipsify('ABCDEFGHIJKLMNOP')).toBe('ABCD\u2026MNOP');
    expect(ellipsify('ABCDEFGH')).toBe('ABCDEFGH');
    expect(ellipsify('ABCDEFGHIJKLMNOPQ')).toBe('ABCD\u2026NOPQ');
  });
});

describe('formatError', () => {
  it('Error, object with message, string, other', () => {
    expect(formatError(new Error('boom'))).toBe('boom');
    expect(formatError({ message: 'obj' })).toBe('obj');
    expect(formatError('text')).toBe('text');
    expect(formatError(new ApiClientError('mainnet_unsupported', 'send arm null', 501))).toBe(t('error.mainnet_unsupported'));
    expect(formatError(new TypeError('Network request failed'))).toBe(t('error.network'));
    expect(formatError(null)).toBe(t('wallet.unknown_error'));
    expect(formatError('  ')).toBe(t('wallet.unknown_error'));
  });
  it('ApiClientError: known code gives the dictionary text, unknown gives a generic line, never the raw message', () => {
    expect(formatError(new ApiClientError('cluster_mismatch', 'raw', 400))).toBe(t('error.cluster_mismatch'));
    expect(formatError(new ApiClientError('weird', 'raw message', 500))).toBe(t('error.server'));
  });
});

describe('UTC formats of the incident and receipt screens', () => {
  it('time of day and date in UTC', () => {
    expect(formatUtcClock('2026-12-12T14:02:11.640Z')).toBe('14:02:11');
    expect(formatUtcClock('2026-12-12T14:02:11.640Z', true)).toBe('14:02:11.6');
    expect(formatUtcDate('2026-12-12T23:59:59.000Z')).toBe('12 Dec');
    expect(formatUtcDate('2026-12-12T00:00:00.000Z', true)).toBe('12 Dec 2026');
    expect(formatUtcDate('2026-12-12T00:00:00.000Z', true, 'ru-RU')).toBe('12 дек. 2026');
  });
});

describe('retryUnlessTimeout', () => {
  const timeout = new TypeError(TIMEOUT_MESSAGE);
  const offline = new TypeError('Network request failed');
  it('retries other failures up to the limit', () => {
    const retry = retryUnlessTimeout(1);
    expect(retry(0, offline)).toBe(true);
    expect(retry(1, offline)).toBe(false);
    expect(retryUnlessTimeout(3)(2, new ApiClientError('server_error', 'x', 500))).toBe(true);
  });
  it('never retries a timed-out request', () => {
    expect(isTimeout(timeout)).toBe(true);
    expect(isTimeout(offline)).toBe(false);
    expect(retryUnlessTimeout(3)(0, timeout)).toBe(false);
  });
});

describe('isNetworkError', () => {
  it('expo/fetch, React Native fetch and the client timeout are network errors; a server answer and other errors are not', () => {
    const lost = [new Error('fetch failed: Unable to resolve host "api.example": No address associated with hostname'), new TypeError('Network request failed'), new TypeError(TIMEOUT_MESSAGE)];
    expect(lost.map(isNetworkError)).toEqual([true, true, true]);
    expect(lost.map((e) => formatError(e))).toEqual(lost.map(() => t('error.network')));
    expect([new ApiClientError('http_error', 'fetch failed: upstream', 502), new Error('The wallet closed'), null].map(isNetworkError)).toEqual([false, false, false]);
  });
});
