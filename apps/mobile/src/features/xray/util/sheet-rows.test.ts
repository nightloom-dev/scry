import type { Fact, Verdict } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { holdView, sheetFacts, walletRows } from './sheet-rows';

const fact = (rule: string, group: Fact['group'], severity: Fact['severity'], key = rule): Fact => ({ rule, severity, group, title: { key: `fact.${key}`, params: {} }, sources: [{ endpoint: 'e', fetchedAt: '2026-01-01T00:00:00Z' }] });

const head = (key: string, status: Verdict['status'] = 'ORIGINAL') => ({ headline: { key, params: {} }, status });
const plain = head('headline.healthy');

describe('sheetFacts', () => {
  it('takes the worst fact of liquidity and smart_money, in that order', () => {
    const r = sheetFacts([fact('a', 'smart_money', 'info'), fact('b', 'liquidity', 'positive'), fact('c', 'liquidity', 'critical'), fact('d', 'creator', 'critical'), fact('e', 'smart_money', 'warn')], plain);
    expect(r.map((f) => f.rule)).toEqual(['c', 'e']);
  });
  it('no groups, no rows', () => expect(sheetFacts([fact('d', 'creator', 'warn')], plain)).toEqual([]));
});

describe('sheetFacts: headline and clone', () => {
  const lp = fact('R07', 'liquidity', 'critical', 'lp_removed');
  const top = fact('R12', 'smart_money', 'warn', 'top_traders_exited');
  const low = fact('R10', 'liquidity', 'warn', 'low_liquidity');
  it('a fact the headline already says is not repeated; the next one in the group is taken', () => {
    expect(sheetFacts([low, fact('R20', 'liquidity', 'info', 'pool_young')], head('headline.low_liquidity')).map((f) => f.rule)).toEqual(['R20']);
  });
  it('"Insiders exiting" covers both of its facts (liquidity removal and top traders exiting)', () => {
    expect(sheetFacts([lp, top], head('headline.insiders_exiting'))).toEqual([]);
    expect(sheetFacts([lp, top, low], head('headline.insiders_exiting')).map((f) => f.rule)).toEqual(['R10']);
  });
  it('clone: the clone explanation (context group) comes first, then the group facts', () => {
    const clone = fact('R11', 'context', 'critical', 'clone');
    expect(sheetFacts([lp, clone, top], head('headline.lp_removed', 'CLONE')).map((f) => f.rule)).toEqual(['R11', 'R12']);
  });
  it('clone: when the headline is already "Clone: 1 of N", the explanation is not repeated', () => {
    expect(sheetFacts([fact('R11', 'context', 'critical', 'clone')], head('headline.clone', 'CLONE'))).toEqual([]);
  });
  it('not a clone: a clone fact does not reach the sheet', () => {
    expect(sheetFacts([fact('R11', 'context', 'critical', 'clone')], plain)).toEqual([]);
  });
});

describe('holdView', () => {
  const p = { holdingAmount: 100, avgEntryUsd: null, pnlUsd: null, portfolioValueUsd: null };
  it('position times price', () => expect(holdView(p, 0.5)).toEqual({ amount: 100, usd: 50 }));
  it('without a price usd is null', () => expect(holdView(p, null)).toEqual({ amount: 100, usd: null }));
  it('no position or no personal block gives null', () => {
    expect(holdView({ ...p, holdingAmount: 0 }, 1)).toBeNull();
    expect(holdView(null, 1)).toBeNull();
  });
});

describe('walletRows', () => {
  const token = (freeReceived: boolean) => ({ mint: 'm', freeReceived, freeTransfers: [], windowDays: 7 });
  it('rows follow the contract fields', () => {
    expect(walletRows({ profitableShare: 0.614, token: token(true) })).toEqual([
      { key: 'win', tone: 'ink', pct: 61 },
      { key: 'free', tone: 'caution' },
    ]);
  });
  it('without free transfers the tone is plain', () => expect(walletRows({ profitableShare: null, token: token(false) })).toEqual([{ key: 'free', tone: 'ink' }]));
  it('an empty wallet has no rows', () => expect(walletRows({ profitableShare: null, token: null })).toEqual([]));
});
