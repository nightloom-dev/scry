import { describe, expect, it } from 'vitest';
import { CgClient, CreditGovernor, type CgFetch } from '../cg/client.js';
import { loadCandidates } from './clones.js';
import { MINT, NOW, OTHER, searchDoc } from './testkit.js';

// scry-9t0.104: tokens/multi and the candidate infos run together; their answers are applied in a fixed order (multi, then infos in candidate order).
const rows = [{ a: MINT, symbol: 'GIGA', reserve: 9000 }, { a: OTHER, symbol: 'GIGA', reserve: 5000 }];
const res = (body: unknown) => ({ status: 200, headers: { get: () => null }, json: async () => body });
const multi = { data: [{ attributes: { address: OTHER, price_usd: '1', coingecko_coin_id: 'multi-coin' } }, { attributes: { address: MINT, price_usd: '1', coingecko_coin_id: 'multi-coin-2' } }] };
const info = (coin: string) => ({ data: { attributes: { gt_verified: true, coingecko_coin_id: coin, holders: { count: 7 } } } });

/** `first`: which kind of call answers first; the others wait for it. `failMulti`: tokens/multi answers 404; `badMulti`: a document without rows. */
function load(first: 'multi' | 'info', opts: { failMulti?: boolean; badMulti?: boolean; slowInfoMs?: number } = {}) {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const fetch: CgFetch = async (url) => {
    const isMulti = url.includes('tokens/multi'), isInfo = /\/tokens\/[^/?]+\/info/.test(url);
    if (isMulti || isInfo) {
      if ((isMulti ? 'multi' : 'info') === first) setTimeout(release, 5); else await gate;
      if (opts.slowInfoMs && isInfo) await new Promise((r) => setTimeout(r, opts.slowInfoMs));
    }
    if (isMulti) return opts.failMulti ? { status: 404, headers: { get: () => null }, json: async () => ({}) } : opts.badMulti ? res({ nonsense: true }) : res(multi);
    if (isInfo) return res(info(url.includes(MINT) ? 'info-coin-mint' : 'info-coin-other'));
    return res(searchDoc(rows));
  };
  const cg = new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(1000), fetch, sleep: async () => {} });
  return loadCandidates(cg, 'GIGA', NOW, 5);
}

describe('loadCandidates: parallel multi and infos, fixed application order', () => {
  for (const first of ['multi', 'info'] as const) {
    it(`${first} answers first: multi's coin id wins, sources are search, multi, infos in candidate order`, async () => {
      const set = await load(first);
      expect(set.cands.map((c) => [c.address, c.coinId])).toEqual([[MINT, 'multi-coin-2'], [OTHER, 'multi-coin']]);
      expect(set.sources.map((s) => s.endpoint)).toEqual(['onchain/search/pools', 'onchain/networks/solana/tokens/multi', 'onchain/networks/solana/tokens/info', 'onchain/networks/solana/tokens/info'].map((e) => expect.stringContaining(e.split('/').pop()!)));
      expect(set.complete).toBe(true);
    });
  }
  it('the sources array is identical in both completion orders', async () => {
    const strip = (s: Awaited<ReturnType<typeof load>>) => s.sources.map((x) => x.endpoint);
    expect(strip(await load('multi'))).toEqual(strip(await load('info')));
  });
  it('a failed tokens/multi marks the candidate set incomplete', async () => {
    expect((await load('info', { failMulti: true })).complete).toBe(false);
  });
  it('a tokens/multi document without rows marks the set incomplete too', async () => {
    expect((await load('info', { badMulti: true })).complete).toBe(false);
  });
  it('the info answers are awaited: a slow info still gives gtVerified and holders', async () => {
    const set = await load('multi', { slowInfoMs: 60 });
    expect(set.cands.map((c) => [c.gtVerified, c.holders])).toEqual([[true, 7], [true, 7]]);
  });
});
