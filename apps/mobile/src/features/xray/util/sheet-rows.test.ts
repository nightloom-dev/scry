import type { Fact } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { holdView, sheetFacts, walletRows } from './sheet-rows';

const fact = (rule: string, group: Fact['group'], severity: Fact['severity']): Fact => ({ rule, severity, group, title: { key: `fact.${rule}`, params: {} }, sources: [{ endpoint: 'e', fetchedAt: '2026-01-01T00:00:00Z' }] });

describe('sheetFacts', () => {
  it('по одному худшему факту liquidity и smart_money, в этом порядке', () => {
    const r = sheetFacts([fact('a', 'smart_money', 'info'), fact('b', 'liquidity', 'positive'), fact('c', 'liquidity', 'critical'), fact('d', 'creator', 'critical'), fact('e', 'smart_money', 'warn')]);
    expect(r.map((f) => f.rule)).toEqual(['c', 'e']);
  });
  it('нет групп — пусто', () => expect(sheetFacts([fact('d', 'creator', 'warn')])).toEqual([]));
});

describe('holdView', () => {
  const p = { holdingAmount: 100, avgEntryUsd: null, pnlUsd: null, portfolioValueUsd: null };
  it('позиция × цена', () => expect(holdView(p, 0.5)).toEqual({ amount: 100, usd: 50 }));
  it('без цены usd = null', () => expect(holdView(p, null)).toEqual({ amount: 100, usd: null }));
  it('нет позиции или персонального блока — null', () => {
    expect(holdView({ ...p, holdingAmount: 0 }, 1)).toBeNull();
    expect(holdView(null, 1)).toBeNull();
  });
});

describe('walletRows', () => {
  it('строки по полям контракта', () => {
    const rows = walletRows({
      profitableShare: 0.614,
      token: { mint: 'm', freeReceived: true, freeTransfers: [], windowDays: 7 },
      alignment: { postTs: '2026-01-01T00:00:00Z', firstBuyOffsetSec: null, supplySharePct: 1, sellsAfterPost: 4, sellsAfterPostPct: 80, sellingNow: true, headline: { key: 'h', params: {} } },
    });
    expect(rows).toEqual([
      { key: 'win', tone: 'ink', pct: 61 },
      { key: 'free', tone: 'caution' },
      { key: 'sells', tone: 'danger', n: 4, pct: 80 },
      { key: 'now', tone: 'danger' },
    ]);
  });
  it('пустой кошелёк — без строк', () => expect(walletRows({ profitableShare: null, token: null, alignment: null })).toEqual([]));
});
