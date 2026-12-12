import { TradeQuoteResponse } from '@scry/shared';
import ok from '@scry/shared/fixtures/tradeQuote.json';
import block from '@scry/shared/fixtures/tradeQuote.block.json';
import { describe, expect, it } from 'vitest';
import { buttonMode, DEFAULT_ARM, floorView, parseAmount, isAmbiguousAmount } from './trade';

const okQ = TradeQuoteResponse.parse(ok);
const blockQ = TradeQuoteResponse.parse(block);
const before = Date.parse(okQ.expiresAt) - 1000;
const after = Date.parse(okQ.expiresAt) + 1000;

describe('buttonMode', () => {
  it('BLOCK из фикстуры — неактивна, OK — тап, WARN — удержание', () => {
    expect(buttonMode(blockQ, before)).toBe('disabled');
    expect(buttonMode(okQ, before)).toBe('press');
    expect(buttonMode({ ...okQ, check: 'WARN' }, before)).toBe('hold');
    expect(buttonMode(undefined, before)).toBe('disabled');
    expect(buttonMode({ ...okQ, bundle: null }, before)).toBe('disabled');
  });
  it('протухшая котировка — неактивна', () => {
    expect(buttonMode(okQ, after)).toBe('disabled');
    expect(buttonMode({ ...okQ, check: 'WARN' }, after)).toBe('disabled');
  });
});

describe('parseAmount', () => {
  it('строгий разбор', () => {
    expect(parseAmount('0,5')).toBe(0.5);
    expect(parseAmount('.5')).toBe(0.5);
    expect(parseAmount('2')).toBe(2);
    expect(parseAmount('0,001')).toBe(0.001);
    expect(isAmbiguousAmount('1,000')).toBe(true);
    expect(isAmbiguousAmount('0,500')).toBe(false);
    for (const bad of ['0', '', 'abc', '0x10', '1e3', '1,000', '-1', ' 1', '1.', '1.2.3']) expect(parseAmount(bad), bad).toBeNull();
  });
});

describe('floorView / DEFAULT_ARM', () => {
  it('квота и взвод по умолчанию — Auto (null)', () => {
    expect(DEFAULT_ARM.floorPct).toBeNull();
    expect(floorView(null, 27)).toEqual({ pct: 27, auto: true });
    expect(floorView(null, undefined)).toEqual({ pct: null, auto: true });
    expect(floorView(null, null)).toEqual({ pct: null, auto: true });
    expect(floorView(35, 27)).toEqual({ pct: 35, auto: false });
  });
});
