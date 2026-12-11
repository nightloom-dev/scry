import { FactGroup, type Fact, type Verdict } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { en } from '../../../lib/i18n/en';
import { formatPrice, formatUsd, GROUP_ORDER, groupFacts, LEVEL_VIEW, pickVerdict } from './xray-card';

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
  });
});
