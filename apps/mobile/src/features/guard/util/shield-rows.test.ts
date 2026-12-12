import type { Guard, Verdict } from '@scry/shared';
import { describe, expect, it } from 'vitest';

import { buildShields, monitoringOn, protectedTotal, savedTotal } from './shield-rows';

const g = (mint: string, status: Guard['status'], extra: Partial<Guard> = {}) => ({ id: `${mint}-${status}`, mint, status, armedAt: '2026-12-01T00:00:00Z', savedUsd: null, ...extra }) as Guard;
const v = (level: Verdict['level'], score: number) => ({ level, score, status: 'ORIGINAL' }) as Verdict;
const tokens = { A: { symbol: 'A', priceUsd: 2 }, B: { symbol: 'B', priceUsd: null }, C: { symbol: 'C', priceUsd: 1 }, D: { symbol: 'D', priceUsd: 5 } };

describe('buildShields', () => {
  const out = buildShields({
    guards: [g('A', 'ARMED'), g('X', 'EXECUTED', { savedUsd: 100 })],
    pending: [{ mint: 'P', amount: 1 }],
    rated: [{ mint: 'A', amount: 10, verdict: v('CLEAN', 92) }],
    spam: [{ mint: 'B', amount: 5 }, { mint: 'C', amount: 4 }, { mint: 'D', amount: 1 }],
    tokens,
  });
  it('строки: pending, оценённые, Guard без позиции', () => {
    expect(out.rows.map((r) => r.mint)).toEqual(['P', 'A', 'X']);
    expect(out.rows[0]?.pending).toBe(true);
    expect(out.rows[1]).toMatchObject({ value: 20, level: 'CLEAN', score: 92 });
    expect(out.rows[2]).toMatchObject({ amount: null, value: null, level: null });
    const loaded = buildShields({ guards: [g('X', 'EXECUTED')], pending: [], rated: [], spam: [], tokens, loaded: true });
    expect(loaded.rows[0]?.value).toBe(0);
  });
  it('Not rated — с ценой, остальное скрыто', () => {
    expect(out.notRated.map((r) => r.mint)).toEqual(['C', 'D']);
    expect(out.hidden.map((r) => r.mint)).toEqual(['B']);
  });
  it('итоги', () => {
    expect(savedTotal([g('X', 'EXECUTED', { savedUsd: 100 }), g('Y', 'CANCELLED')])).toBe(100);
    expect(protectedTotal(out.rows)).toBe(20);
  });
  it('спам-позиция с Guard остаётся в строках; живой Guard главнее', () => {
    const r = buildShields({ guards: [g('B', 'CANCELLED', { armedAt: '2026-12-02T00:00:00Z' }), g('B', 'ARMED')], pending: [], rated: [], spam: [{ mint: 'B', amount: 1 }], tokens });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]?.guard?.status).toBe('ARMED');
  });
});

describe('monitoringOn', () => {
  const now = Date.parse('2026-12-12T10:00:00Z');
  it('нет heartbeat — не утверждаем', () => {
    expect(monitoringOn(null, now)).toBe(false);
    expect(monitoringOn('garbage', now)).toBe(false);
  });
  it('свежий — да, старше 60 с — нет', () => {
    expect(monitoringOn('2026-12-12T09:59:30Z', now)).toBe(true);
    expect(monitoringOn('2026-12-12T09:58:59Z', now)).toBe(false);
  });
});
