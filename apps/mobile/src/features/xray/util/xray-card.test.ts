import { FactGroup, type Fact, type Verdict } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { en } from '../../../lib/i18n/en';
import { factValue, GROUP_ORDER, groupFacts, isProvisional, pickVerdict, scoreNote, topFacts } from './xray-card';
import { LEVEL_VIEW } from '../../../lib/level-view';

const src = [{ endpoint: '/x', fetchedAt: '2026-12-11T00:00:00Z' }];
const fact = (rule: string, group: Fact['group'], severity: Fact['severity']): Fact => ({
  rule, group, severity, title: { key: 'k', params: {} }, sources: src,
});
const verdict = (level: Verdict['level']) => ({ level }) as Verdict;

describe('groupFacts', () => {
  it('groups follow GROUP_ORDER, empty ones are omitted, facts within a group go by severity', () => {
    const g = groupFacts([
      fact('a', 'context', 'positive'), fact('b', 'liquidity', 'warn'), fact('c', 'liquidity', 'critical'),
      fact('d', 'creator', 'info'), fact('e', 'liquidity', 'info'),
    ]);
    expect(g.map((x) => x.group)).toEqual(['creator', 'liquidity', 'context']);
    expect(g[1]!.facts.map((f) => f.rule)).toEqual(['c', 'b', 'e']);
    expect(g[1]!.titleKey).toBe('xray.group.liquidity');
  });
  it('empty list -> no groups', () => expect(groupFacts([])).toEqual([]));
});

describe('factValue', () => {
  it('a detail is the row value, except a link detail (news, insight)', () => {
    const value = { key: 'fact.x_detail', params: { usd: 5 } };
    expect(factValue({ ...fact('a', 'context', 'info'), detail: value })).toBe(value);
    expect(factValue({ ...fact('N01', 'context', 'info'), detail: { key: 'fact.news_link', params: { url: 'https://example.com/a' } } })).toBeUndefined();
    expect(factValue(fact('b', 'context', 'info'))).toBeUndefined();
  });
});

describe('pickVerdict', () => {
  it('quick only -> not refined', () => {
    const q = verdict('CLEAN');
    expect(pickVerdict(q, undefined)).toEqual({ verdict: q, refined: false });
  });
  it('deep replaces quick and is marked refined', () => {
    const d = verdict('DANGER');
    expect(pickVerdict(verdict('CLEAN'), d)).toEqual({ verdict: d, refined: true });
  });
  it('nothing -> undefined', () => expect(pickVerdict()).toEqual({ verdict: undefined, refined: false }));
});

describe('LEVEL_VIEW', () => {
  it('each level has its own color, icon and an existing text key', () => {
    const v = Object.values(LEVEL_VIEW);
    expect(new Set(v.map((x) => x.icon)).size).toBe(3);
    expect(new Set(v.map((x) => x.textClass)).size).toBe(3);
    for (const x of v) expect(en).toHaveProperty([x.labelKey]);
  });
  it('GROUP_ORDER covers FactGroup, dictionary keys exist', () => {
    expect(new Set(GROUP_ORDER)).toEqual(new Set(FactGroup.options));
    for (const k of FactGroup.options) expect(en).toHaveProperty([`xray.group.${k}`]);
  });
});

describe('topFacts', () => {
  it('3 most severe, server order on a tie', () => {
    const r = topFacts([
      fact('p1', 'context', 'positive'), fact('i1', 'flow', 'info'), fact('w1', 'crowd', 'warn'),
      fact('c1', 'creator', 'critical'), fact('w2', 'liquidity', 'warn'),
    ]);
    expect(r.map((f) => f.rule)).toEqual(['c1', 'w1', 'w2']);
  });
  it('fewer than three: as many as there are; duplicate rules dropped; input not mutated', () => {
    const input = [fact('a', 'flow', 'info'), fact('a', 'flow', 'critical'), fact('b', 'flow', 'warn')];
    expect(topFacts(input).map((f) => f.rule)).toEqual(['b', 'a']);
    expect(input.map((f) => f.severity)).toEqual(['info', 'critical', 'warn']);
    expect(topFacts([])).toEqual([]);
  });
  it('news and insight never make the top facts', () => {
    const news = { ...fact('N01', 'context', 'info'), title: { key: 'fact.news', params: { title: 'T', ago: 60 } } };
    const insight = { ...fact('N02', 'context', 'info'), title: { key: 'fact.insight', params: { title: 'T', ago: 60 } } };
    expect(topFacts([news, insight, fact('p1', 'context', 'positive')]).map((f) => f.rule)).toEqual(['p1']);
  });
});

describe('scoreNote', () => {
  const asOf = '2026-12-14T10:00:00Z';
  it('provisional (no deep yet, deep loading): short refining note even for a fast partial:false CLEAN, no age', () => {
    expect(isProvisional({ refined: false, refining: true })).toBe(true);
    expect(scoreNote({ partial: false, dataAsOf: asOf }, { refined: false, refining: true })).toBe('xray.refining');
  });
  it('a real deep verdict is never provisional while it is re-polled or refetched', () => {
    expect(isProvisional({ refined: true, refining: true })).toBe(false);
    expect(scoreNote({ partial: false, dataAsOf: asOf }, { refined: true, refining: true })).toBe('updated');
    expect(scoreNote({ partial: true }, { refined: true, refining: true })).toBe('xray.partial');
  });
  it('deep verdict, polling over: missing data or age', () => {
    expect(scoreNote({ partial: true }, { refined: true, refining: false })).toBe('xray.partial_done');
    expect(scoreNote({ partial: false, dataAsOf: asOf }, { refined: true, refining: false })).toBe('updated');
    expect(scoreNote({ partial: false }, { refined: true, refining: false })).toBeNull();
  });
  it('single-verdict cards (wallet, RWA) pass no phase: never provisional, a note only when partial, no age', () => {
    expect(isProvisional()).toBe(false);
    expect(scoreNote({ partial: false, dataAsOf: asOf })).toBeNull();
    expect(scoreNote({ partial: true, dataAsOf: asOf })).toBe('xray.partial_done');
  });
  it('deep failed: the fast verdict is never final, even as partial:false', () => {
    expect(isProvisional({ refined: false, refining: false })).toBe(false);
    expect(scoreNote({ partial: false, dataAsOf: asOf }, { refined: false, refining: false })).toBe('xray.partial_done');
  });
});
