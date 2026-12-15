import { describe, expect, it } from 'vitest';
import { en } from '../../../lib/i18n/en';
import fixture from '@scry/shared/fixtures/incident.json';
import { chartLabelKey, incidentLevel, sortEvents, tPlus, tPlusSec, triggerAt } from './incident';

describe('incident util', () => {
  it('chart label: before the alarm only when no point is later than the incident start', () => {
    const createdAt = '2026-12-15T16:46:39.000Z';
    const at = Date.parse(createdAt);
    expect(chartLabelKey({ createdAt, chart: [[at - 60_000, 1], [at - 1000, 2.18]] })).toBe('incident.chart_before');
    expect(chartLabelKey({ createdAt, chart: [[at - 60_000, 1], [at, 2.18]] })).toBe('incident.chart_before');
    expect(chartLabelKey({ createdAt, chart: [[at - 60_000, 1], [at + 15_000, 0.2]] })).toBe('incident.chart');
    expect(chartLabelKey({ createdAt, chart: [] })).toBe('incident.chart');
  });
  it('level 3 = DANGER, lower = CAUTION', () => {
    expect([1, 2, 3].map(incidentLevel)).toEqual(['CAUTION', 'CAUTION', 'DANGER']);
  });
  it('timeline by time, equal times keep order', () => {
    const e = (at: string, k: string) => ({ at, kind: 'signal' as const, text: { key: k, params: {} }, tx: null });
    const out = sortEvents([e('2026-12-11T19:31:00.000Z', 'c'), e('2026-12-11T19:30:00.000Z', 'a'), e('2026-12-11T19:30:00.000Z', 'b')]);
    expect(out.map((x) => x.text.key)).toEqual(['a', 'b', 'c']);
  });
  it('T+ from the first event, never below zero', () => {
    expect([tPlus('2026-12-12T14:02:12.400Z', '2026-12-12T14:02:11.000Z'), tPlus('2026-12-12T14:02:10.000Z', '2026-12-12T14:02:11.000Z')]).toEqual(['T+1.4 s', 'T+0.0 s']);
  });
  it('trigger is the first signal event, otherwise the first event', () => {
    const e = (at: string, kind: 'signal' | 'tx') => ({ at, kind, text: { key: 'k', params: {} }, tx: null });
    expect(triggerAt([e('2026-12-12T14:02:10.000Z', 'tx'), e('2026-12-12T14:02:11.000Z', 'signal')])).toBe('2026-12-12T14:02:11.000Z');
    expect(triggerAt([e('2026-12-12T14:02:10.000Z', 'tx')])).toBe('2026-12-12T14:02:10.000Z');
    expect(triggerAt([])).toBeUndefined();
  });
  it('fixture: the tx row is T+1.4 s and matches params.sec', () => {
    const events = sortEvents(fixture.events as never);
    const from = triggerAt(events)!;
    const tx = events.find((e) => e.kind === 'tx')!;
    expect(tPlus(tx.at, from)).toBe('T+1.4 s');
    expect(tPlusSec(tx.at, from)).toBe(String((tx.text.params as { sec: number }).sec));
  });
  it('fixture keys exist in the dictionary', () => {
    for (const k of ['headline.lp_removed', 'event.signal.S1', 'event.auto_exit']) expect(en).toHaveProperty([k]);
  });
});
