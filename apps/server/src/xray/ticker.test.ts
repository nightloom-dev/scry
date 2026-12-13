import { readFileSync } from 'node:fs';
import { ApiError, routes } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { MINT, OTHER, addr, appWith, getJson, infoDoc, multiDoc, searchDoc, type Table } from './testkit.js';

// ADR-0024: fields the server fills before the shared fixture has them. The list shrinks to nothing when the fixture gets the fields; any other extra key still fails.
const ADR_0024_KEYS = ['note']; // 'level' only with a database
const re = (s: string) => new RegExp(s);
const orig = { a: OTHER, coin: 'gigachad-2', reserve: 2_500_000, ageSec: 86_400 * 80 };
type Rows = Parameters<typeof searchDoc>[0];
const table = (rows: Rows = [{ a: MINT, reserve: 43_000 }, orig], extra: Table = []): Table => [
  ...extra,
  [re(`/tokens/${OTHER}/info`), infoDoc({ gt_verified: true, coingecko_coin_id: 'gigachad-2', holders: { count: 50_000 } })],
  [re('/info'), infoDoc({ holders: { count: 120 } })],
  [re('tokens/multi'), multiDoc(rows.map((r) => ({ a: r.a, price: 0.01 })))],
  [re('search/pools'), searchDoc(rows)],
  [re('rwas/list'), [{ id: 'nvidia', symbol: 'NVDA' }]],
];
const get = (t: Table, symbol = 'GIGA', opts = {}) => getJson(appWith(t, opts).app, `/v1/xray/ticker/${symbol}`);

describe('GET /v1/xray/ticker/:symbol', () => {
  it('ranks the original first and lists clones; parses with the route schema and matches the fixture shape', async () => {
    const fx = JSON.parse(readFileSync(new URL('../../../../packages/shared/fixtures/xrayTicker.json', import.meta.url), 'utf8')) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await get(table());
    expect(r.status).toBe(200);
    const b = routes.xrayTicker.response.parse(r.body);
    expect(Object.keys(b).sort()).toEqual(Object.keys(fx).sort());
    expect(Object.keys(b.canonical!).filter((k) => !ADR_0024_KEYS.includes(k)).sort()).toEqual(Object.keys(fx.canonical).sort());
    expect(b).toMatchObject({ symbol: 'GIGA', count: 2, ambiguous: false, rwaId: null, note: { key: 'clones.note' }, canonical: { address: OTHER, status: 'ORIGINAL', coingeckoCoinId: 'gigachad-2', holders: 50_000, priceUsd: 0.01 } });
    expect(b.clones).toHaveLength(1);
    expect(b.clones[0]).toMatchObject({ address: MINT, status: 'CLONE', holders: 120 });
    expect(b.canonical!.score).toBeGreaterThan(b.clones[0]!.score + 10);
  });

  it('stops paging at a short page; a full page continues up to page 5; multi is one batch', async () => {
    const short = appWith(table());
    await getJson(short.app, '/v1/xray/ticker/GIGA');
    expect(short.urls.filter((u) => u.includes('search/pools'))).toHaveLength(1);
    const full = appWith(table(Array.from({ length: 20 }, (_, i) => ({ a: i ? addr(i % 10) : MINT, symbol: i ? 'FILL' : 'GIGA' }))));
    await getJson(full.app, '/v1/xray/ticker/GIGA');
    expect(full.urls.filter((u) => u.includes('search/pools')).map((u) => /page=(\d)/.exec(u)![1]).sort()).toEqual(['1', '2', '3', '4', '5']);
    expect(full.urls.filter((u) => u.includes('tokens/multi'))).toHaveLength(1);
  });

  it('a $ prefix and case do not matter; symbols of other tokens are not clones', async () => {
    const t = table([{ a: MINT }, { a: OTHER, symbol: 'giga', coin: 'x', reserve: 9e6 }, { a: addr3(), symbol: 'NOPE' }]);
    expect((await get(t, '%24GIGA')).body.count).toBe(2);
  });

  it('two near-equal candidates are ambiguous', async () => {
    const r = await get(table([{ a: MINT, coin: 'a', reserve: 1e6 }, { a: OTHER, coin: 'b', reserve: 1e6 }], [[re(`/tokens/${OTHER}/info`), infoDoc()]]));
    expect(r.body).toMatchObject({ ambiguous: true, note: { key: 'clones.ambiguous' } });
  });

  it('no token with that symbol: count 0, canonical null', async () => {
    const r = await get(table([]));
    expect(r.body).toMatchObject({ count: 0, canonical: null, clones: [], note: { key: 'clones.none' } });
  });

  it('a symbol that is an RWA gets its rwaId; a failed rwas/list leaves rwaId null and says incomplete', async () => {
    expect((await get(table(), 'NVDA')).body.rwaId).toBe('nvidia');
    const r = await get(table([{ a: MINT }, orig], [[re('rwas/list'), 500]]));
    expect([r.status, r.body.rwaId, r.body.note.key]).toEqual([200, null, 'clones.incomplete']);
  });

  it('pool search failing is 502, a failed later page only makes the list incomplete, bad symbol 400, no key 503, no token 401', async () => {
    expect([(await get([[re('search/pools'), 500]])).status, (await get([[re('search/pools'), 500]])).body.error.code]).toEqual([502, 'upstream_unavailable']);
    const full = Array.from({ length: 20 }, (_, i) => ({ a: i ? addr(i % 10) : MINT, symbol: i ? 'FILL' : 'GIGA' }));
    const page2 = await get(table(full, [[re('page=2'), 500]]));
    expect([page2.status, page2.body.note.key]).toEqual([200, 'clones.incomplete']);
    expect(ApiError.parse((await get(table(), 'WAYTOOLONGSYMBOLXX')).body).error.code).toBe('invalid_symbol');
    expect((await getJson(appWith(table(), {}, false).app, '/v1/xray/ticker/GIGA')).status).toBe(503);
    expect((await getJson(appWith(table()).app, '/v1/xray/ticker/GIGA', null)).status).toBe(401);
  });

  it('input follows the shared ticker grammar: letter first, 2-15 letters or digits', async () => {
    const code = async (s: string) => (await get(table(), s)).status;
    expect([await code('GIGA'), await code('%24GIGA'), await code('A1'), await code('9LIVES'), await code('A'), await code('A-B'), await code('A'.repeat(16))]).toEqual([200, 200, 200, 400, 400, 400, 400]);
  });

  it('a slow search counts as failed (502 within the budget)', async () => {
    const r = await get(table([{ a: MINT }], [[re('search/pools'), 'hang']]), 'GIGA', { budgetMs: 100 });
    expect(r.status).toBe(502);
  });
});
const addr3 = () => addr(5);
