import { FactGroup, type Fact, type Verdict } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { en } from '../../../lib/i18n/en';
import { GROUP_ORDER, groupFacts, isProvisional, pickVerdict, scoreNote, topFacts } from './xray-card';
import { LEVEL_VIEW } from '../../../lib/level-view';

const src = [{ endpoint: '/x', fetchedAt: '2026-12-11T00:00:00Z' }];
const fact = (rule: string, group: Fact['group'], severity: Fact['severity']): Fact => ({
  rule, group, severity, title: { key: 'k', params: {} }, sources: src,
});
const verdict = (level: Verdict['level']) => ({ level }) as Verdict;

describe('groupFacts', () => {
  it('порядок групп по §4.6, пустые опущены, внутри — по серьёзности', () => {
    const g = groupFacts([
      fact('a', 'context', 'positive'), fact('b', 'liquidity', 'warn'), fact('c', 'liquidity', 'critical'),
      fact('d', 'creator', 'info'), fact('e', 'liquidity', 'info'),
    ]);
    expect(g.map((x) => x.group)).toEqual(['creator', 'liquidity', 'context']);
    expect(g[1]!.facts.map((f) => f.rule)).toEqual(['c', 'b', 'e']);
    expect(g[1]!.titleKey).toBe('xray.group.liquidity');
  });
  it('пустой список -> нет групп', () => expect(groupFacts([])).toEqual([]));
});

describe('pickVerdict', () => {
  it('только быстрый -> не уточнён', () => {
    const q = verdict('CLEAN');
    expect(pickVerdict(q, undefined)).toEqual({ verdict: q, refined: false });
  });
  it('глубокий заменяет быстрый и помечен «уточнено»', () => {
    const d = verdict('DANGER');
    expect(pickVerdict(verdict('CLEAN'), d)).toEqual({ verdict: d, refined: true });
  });
  it('ничего -> undefined', () => expect(pickVerdict()).toEqual({ verdict: undefined, refined: false }));
});

describe('LEVEL_VIEW (§11.5)', () => {
  it('у каждого уровня свой цвет, иконка и существующий ключ текста', () => {
    const v = Object.values(LEVEL_VIEW);
    expect(new Set(v.map((x) => x.icon)).size).toBe(3);
    expect(new Set(v.map((x) => x.textClass)).size).toBe(3);
    for (const x of v) expect(en).toHaveProperty([x.labelKey]);
  });
  it('GROUP_ORDER покрывает FactGroup, ключи словаря есть', () => {
    expect(new Set(GROUP_ORDER)).toEqual(new Set(FactGroup.options));
    for (const k of FactGroup.options) expect(en).toHaveProperty([`xray.group.${k}`]);
  });
});

describe('topFacts', () => {
  it('3 самых серьёзных, при равенстве — порядок сервера', () => {
    const r = topFacts([
      fact('p1', 'context', 'positive'), fact('i1', 'flow', 'info'), fact('w1', 'crowd', 'warn'),
      fact('c1', 'creator', 'critical'), fact('w2', 'liquidity', 'warn'),
    ]);
    expect(r.map((f) => f.rule)).toEqual(['c1', 'w1', 'w2']);
  });
  it('меньше трёх — сколько есть; дубли rule отброшены; вход не мутируется', () => {
    const input = [fact('a', 'flow', 'info'), fact('a', 'flow', 'critical'), fact('b', 'flow', 'warn')];
    expect(topFacts(input).map((f) => f.rule)).toEqual(['b', 'a']);
    expect(input.map((f) => f.severity)).toEqual(['info', 'critical', 'warn']);
    expect(topFacts([])).toEqual([]);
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
