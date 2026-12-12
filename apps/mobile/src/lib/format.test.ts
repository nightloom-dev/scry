import { describe, expect, it } from 'vitest';
import { t } from './i18n';
import { ellipsify, formatError, formatHm, formatNum, formatPct, formatPrice, formatShortDate, formatUsd } from './format';

describe('форматирование', () => {
  it('цена: 4 значащие цифры', () => {
    expect(formatPrice(0.00042)).toBe('$0.00042');
    expect(formatPrice(1.23456)).toBe('$1.23');
    expect(formatPrice(97123.45)).toBe('$97,123.45');
    expect(formatPrice(null)).toBe('-');
  });
  it('суммы: 2 знака, знак перед $', () => {
    expect(formatUsd(-12.5)).toBe('\u2212$12.50');
    expect(formatUsd(1234)).toBe('$1,234.00');
    expect(formatUsd(1284.4, 0)).toBe('$1,284');
  });
});

describe('formatPct', () => {
  it('знак только у положительных', () => expect([formatPct(0.39), formatPct(-1), formatPct(0)]).toEqual(['+0.39%', '-1%', '0%']));
});

describe('formatHm / formatShortDate', () => {
  const d = new Date(2026, 11, 12, 9, 5);
  it('время без секунд и короткая дата по локали', () => {
    expect(formatHm(d)).toBe(d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    expect(formatHm(d)).toMatch(/9:05/);
    expect(formatShortDate(d)).toMatch(/12/);
  });
});

describe('formatNum', () => {
  it('до 4 знаков', () => expect([formatNum(1520), formatNum(0.123456)]).toEqual(['1,520', '0.1235']));
});

describe('ellipsify', () => {
  it('сокращает длинное, короткое не трогает', () => {
    expect(ellipsify('ABCDEFGHIJKLMNOP', 4)).toBe('ABCD...MNOP');
    expect(ellipsify('ABCDEFGH', 4)).toBe('ABCDEFGH');
    expect(ellipsify('ABCDEFGHIJKLMNOPQ')).toBe('ABCDEF...LMNOPQ');
  });
});

describe('formatError', () => {
  it('Error, объект с message, строка, прочее', () => {
    expect(formatError(new Error('boom'))).toBe('boom');
    expect(formatError({ message: 'obj' })).toBe('obj');
    expect(formatError('text')).toBe('text');
    expect(formatError(null)).toBe(t('wallet.unknown_error'));
    expect(formatError('  ')).toBe(t('wallet.unknown_error'));
  });
});
