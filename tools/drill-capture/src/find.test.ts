import { describe, expect, it } from 'vitest';
import type { Api } from './api.js';
import { find, removalSeries, worstDrop } from './find.js';

const T0 = Date.parse('2026-12-01T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const L = 'abcdefghij';
const addr = (n: number) => `ScrySynth${L[Math.floor(n / 10)]}${L[n % 10]}`.padEnd(40, 'x'); // 40 chars of base58, obviously fake

type Spec = { reserve: number; removals?: number[][]; /** [minute, usd] */ prices?: number[][] /** [second, close] */ };
function fakeApi(specs: Spec[]): { api: Api; paths: string[] } {
  const paths: string[] = [];
  const poolOf = (path: string) => specs.find((_, i) => path.includes(addr(i)))!;
  const api: Api = {
    calls: () => paths.length,
    raw: async () => Buffer.alloc(0),
    json: async (path) => {
      paths.push(path);
      if (path.endsWith('/megafilter')) {
        return { data: specs.map((s, i) => ({ id: `solana_${addr(i)}`, attributes: { address: addr(i), reserve_in_usd: String(s.reserve) }, relationships: { base_token: { data: { id: `solana_${addr(i + 50)}` } }, dex: { data: { id: 'pumpswap' } } } })),
          included: specs.map((_, i) => ({ type: 'token', id: `solana_${addr(i + 50)}`, attributes: { address: addr(i + 50), symbol: `T${i}`, name: `Token ${i}` } })) };
      }
      const s = poolOf(path);
      if (path.endsWith('/liquidity_events')) return { data: (s.removals ?? []).map(([m, usd]) => ({ attributes: { block_timestamp: iso(T0 + m! * 60_000), tx_hash: 'fake', tx_from_address: 'FakeRemover1111111111111111111111111111111111', kind: 'remove', volume_in_usd: String(usd) } })) };
      return { data: { attributes: { ohlcv_list: (s.prices ?? []).map(([sec, c]) => [T0 / 1000 + sec!, c, c, c, c, 1]) } } };
    },
  };
  return { api, paths };
}
const opts = { maxPools: 30, since: T0 - 3_600_000, dexes: ['pumpswap'], now: T0 + 3_600_000 };

describe('find', () => {
  it('keeps a 30% removal and an 80% drop, drops a quiet pool', async () => {
    const { api } = fakeApi([
      { reserve: 700, removals: [[1, 300]] }, // 300 / (700 + 300) = 30%
      { reserve: 1000, prices: [[0, 1], [300, 0.2]] }, // -80% in 5 minutes
      { reserve: 1000, removals: [[1, 100]], prices: [[0, 1], [300, 0.5]] }, // 9%, -50%
    ]);
    const r = await find(api, opts);
    expect(r.candidates.map((c) => c.symbol)).toEqual(['T0', 'T1']);
    expect(r.candidates[0]).toMatchObject({ share: 0.3, removals: 1 });
    expect(r.candidates[1]!.drop).toBeCloseTo(0.8);
    expect(r.candidates[0]!.capture).toMatch(/^capture --pool ScrySynthaa\S+ --from 2026-12-01T11:41:00.000Z --to 2026-12-01T12:11:00.000Z --slug t0-20261201 --out /);
  });

  it('counts separate removals and the span of a series', async () => {
    const { api } = fakeApi([{ reserve: 100, removals: [[0, 100], [1, 100], [2, 100], [60, 5]] }]); // three removals in a series, one hour later
    const [c] = (await find(api, opts)).candidates;
    expect(c).toMatchObject({ removals: 3, spanMs: 120_000 });
    expect(c!.share).toBeCloseTo(300 / 405);
  });

  it('respects --max-pools and reports its calls', async () => {
    const { api, paths } = fakeApi(Array.from({ length: 6 }, () => ({ reserve: 10, removals: [[1, 1000]] })));
    const r = await find(api, { ...opts, maxPools: 2 });
    expect(r.examined).toBe(2);
    expect(paths.filter((p) => p.endsWith('/liquidity_events'))).toHaveLength(2);
    expect(r.calls).toBe(2 + 2 * 2); // two megafilter lists + two calls per pool
  });
});

describe('series and drop', () => {
  it('removalSeries: unknown reserve gives no share; worstDrop looks only 10 minutes ahead', () => {
    expect(removalSeries([{ at: T0, kind: 'remove', provider: 'x', usd: 5 }], null)?.share).toBeNull();
    expect(worstDrop([{ at: T0, close: 1 }, { at: T0 + 11 * 60_000, close: 0.1 }])?.drop).toBeUndefined();
  });
});
