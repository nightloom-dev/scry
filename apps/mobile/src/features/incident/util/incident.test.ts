import { describe, expect, it } from 'vitest';
import { en } from '../../../lib/i18n/en';
import { incidentLevel, sortEvents, tPlus } from './incident';

describe('incident util', () => {
  it('уровень 3 = DANGER, ниже = CAUTION', () => {
    expect([1, 2, 3].map(incidentLevel)).toEqual(['CAUTION', 'CAUTION', 'DANGER']);
  });
  it('хронология по времени, равные сохраняют порядок', () => {
    const e = (at: string, k: string) => ({ at, kind: 'signal' as const, text: { key: k, params: {} }, tx: null });
    const out = sortEvents([e('2026-12-11T19:31:00.000Z', 'c'), e('2026-12-11T19:30:00.000Z', 'a'), e('2026-12-11T19:30:00.000Z', 'b')]);
    expect(out.map((x) => x.text.key)).toEqual(['a', 'b', 'c']);
  });
  it('T+ от первого события, не раньше нуля', () => {
    expect([tPlus('2026-12-12T14:02:12.400Z', '2026-12-12T14:02:11.000Z'), tPlus('2026-12-12T14:02:10.000Z', '2026-12-12T14:02:11.000Z')]).toEqual(['T+1.4 s', 'T+0.0 s']);
  });
  it('ключи фикстур есть в словаре', () => {
    for (const k of ['headline.lp_removed', 'event.signal.S1', 'event.auto_exit']) expect(en).toHaveProperty([k]);
  });
});
