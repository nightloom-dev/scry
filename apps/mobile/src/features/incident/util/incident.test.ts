import { describe, expect, it } from 'vitest';
import { en } from '../../../lib/i18n/en';
import { chartView, explorerTxUrl, incidentLevel, sortEvents } from './incident';

const sig = 'EFMA5482qvnJzvNzqrUy6vTHV4QfYFygM14xjLzk3RaJVxhWo9yMPYE5chNrbAeDNqf3tv3xGwabZXGH9nLcU82';

describe('incident util', () => {
  it('Explorer: devnet с cluster, mainnet без', () => {
    expect(explorerTxUrl(sig, 'devnet')).toBe(`https://explorer.solana.com/tx/${sig}?cluster=devnet`);
    expect(explorerTxUrl(sig, 'mainnet')).toBe(`https://explorer.solana.com/tx/${sig}`);
  });
  it('уровень 3 = DANGER, ниже = CAUTION', () => {
    expect([1, 2, 3].map(incidentLevel)).toEqual(['CAUTION', 'CAUTION', 'DANGER']);
  });
  it('хронология по времени, равные сохраняют порядок', () => {
    const e = (at: string, k: string) => ({ at, kind: 'signal' as const, text: { key: k, params: {} }, tx: null });
    const out = sortEvents([e('2026-12-11T19:31:00.000Z', 'c'), e('2026-12-11T19:30:00.000Z', 'a'), e('2026-12-11T19:30:00.000Z', 'b')]);
    expect(out.map((x) => x.text.key)).toEqual(['a', 'b', 'c']);
  });
  it('график: точки, first/last и % из одного отсортированного массива', () => {
    expect(chartView([[2000, 0.012], [0, 0.021]])).toEqual({
      points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], first: 0.021, last: 0.012, changePct: -42.9,
    });
    expect(chartView([[5, 1]]).points).toEqual([{ x: 0.5, y: 0.5 }]);
    expect(chartView([])).toEqual({ points: [], first: null, last: null, changePct: null });
  });
  it('ключи фикстур есть в словаре', () => {
    for (const k of ['headline.lp_removed', 'event.signal.S1', 'event.auto_exit']) expect(en).toHaveProperty([k]);
  });
});
