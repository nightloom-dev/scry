import { describe, expect, it } from 'vitest';
import { t } from './i18n';
import { formatUsdShort } from './usd';

describe('formatUsdShort', () => {
  it.each([
    [18000, '$18K'],
    [1234567, '$1.2M'],
    [2500, '$2.5K'],
    [999950, '$1M'],
    [950, '$950'],
    [999.6, '$1K'],
    [999.4, '$999'],
    [0.5, '$0.50'],
    [-18000, '−$18K'],
    [3_400_000_000, '$3.4B'],
  ])('%d -> %s', (n, s) => expect(formatUsdShort(n)).toBe(s));
});

describe('t(): numeric usd', () => {
  it('a number is formatted short; the $ sign comes from the formatter, not the template', () => {
    expect(t('fact.lp_removed', { usd: 18000, pct: 42, ago: 240 })).toBe('$18K liquidity (42%) removed 4m ago');
    expect(t('headline.low_liquidity', { usd: 4231 })).toBe('Low liquidity: $4.2K in the pool');
  });
  it('a string usd (already formatted) is left as is', () => {
    expect(t('guard.saved', { usd: '$1.00' })).toBe('Saved $1.00');
  });
});
