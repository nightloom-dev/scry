import { readFileSync } from 'node:fs';
import { routes } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { TOKEN, PT, POOL, RWA_MINT, WALLET, bearer, expectKeys, flowDoc, trade, appWith, getJson, iso, memRwa, NOW, type Table } from './testkit.js';
import { marketClosed } from './rwa.js';

const ADR_0024_KEYS = ['verdict', 'change24hPct', 'backing', 'redeemable', 'liveFlow', 'personal']; // ADR-0024: the shape test feeds all of them (trades of the top pool, a connected wallet)
const re = (s: string) => new RegExp(s);
const row = { mint: RWA_MINT, rwaId: 'nvidia', issuerId: 'xstocks', symbol: 'nvdax', updatedAt: '2026-12-12T03:00:00.000Z' };
// live flat shape of rwas/{id}: no data.attributes wrapper, numeric price, lowercase symbols
const asset = { name: 'NVIDIA', symbol: 'nvda', tokenized_market_data: { current_price: 181.2 }, tokens: [{ platforms: { solana: RWA_MINT, ethereum: '0xabc' }, issuer_details: { id: 'xstocks-ecosys', name: 'xStocks' }, name: 'NVIDIA xStock', symbol: 'nvdax' }] };
const multi = { data: [{ attributes: { address: RWA_MINT, price_usd: '181.9' }, relationships: { top_pools: { data: [{ id: `solana_${POOL}` }] } } }], included: [{ id: `solana_${POOL}`, type: 'pool', attributes: { reserve_in_usd: '1200000' } }] };
const chart = { tokenized_prices: [[1765400000000, 180.1], [1765486400000, 181.2]], tokenized_market_caps: [[1765400000000, 1]], tokenized_total_volumes: [[1765400000000, 1]] };
const table = (over: Table = []): Table => [...over, [PT, flowDoc([trade('buy', 100, 60, { mint: RWA_MINT })])], [re('/wallets/.+/balances'), { data: { attributes: { balances: [{ address: RWA_MINT, symbol: 'X', balance: '2', value_usd: '360' }] } } }], [re('rwas/list'), [{ id: 'nvidia', symbol: 'NVDA' }, { id: 'tesla', symbol: 'TSLA' }]], [re('rwas/nvidia/market_chart'), chart], [re('rwas/nvidia\\?'), asset], [re('tokens/multi'), multi]];
const get = (t: Table, q = 'NVDA', x: Parameters<typeof appWith>[1] = { rwa: memRwa([row]) }) => getJson(appWith(t, x).app, `/v1/xray/rwa/${q}`);

describe('GET /v1/xray/rwa/:query', () => {
  it('asset, Solana tokens with issuer, price, premium to the aggregated price and pool reserve; chart; attribution', async () => {
    const fx = JSON.parse(readFileSync(new URL('../../../../packages/shared/fixtures/xrayRwa.json', import.meta.url), 'utf8')) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await getJson(appWith(table(), { rwa: memRwa([row]) }).app, `/v1/xray/rwa/%24nvda?wallet=${WALLET}`, TOKEN, { authorization: await bearer(WALLET) });
    expect(r.status).toBe(200);
    const b = routes.xrayRwa.response.parse(r.body);
    expectKeys(b, fx, ADR_0024_KEYS, 'body');
    expectKeys(b.tokens[0]!, fx.tokens[0], [], 'token');
    expect(b).toMatchObject({ asset: { id: 'nvidia', name: 'NVIDIA', symbol: 'NVDA' }, aggregatedPriceUsd: 181.2, chart: [[1765400000000, 180.1], [1765486400000, 181.2]] });
    expect(b.tokens).toEqual([{ mint: RWA_MINT, issuer: 'xStocks', symbol: 'NVDAX', priceUsd: 181.9, premiumPct: 0.39, topPoolReserveUsd: 1_200_000 }]);
    expect(b.sources.map((s) => s.endpoint)).toEqual(expect.arrayContaining(['rwas/list', 'rwas/{id}', 'rwas/{id}/market_chart']));
    for (const s of b.sources) expect(s.fetchedAt).toBe(iso(NOW));
  });

  it('live shapes: issuer is issuer_details.name (then its id, never the token name); an old `prices` key does not draw a chart', async () => {
    const tok = (d: unknown) => ({ ...asset, tokens: [{ platforms: { solana: RWA_MINT }, name: 'NVIDIA xStock', symbol: 'nvdax', issuer_details: d }] });
    const byId = await get(table([[re('rwas/nvidia\\?'), tok({ id: 'xstocks-ecosys' })]]), 'NVDA', {});
    expect(byId.body.tokens[0].issuer).toBe('xstocks-ecosys');
    const none = await get(table([[re('rwas/nvidia\\?'), tok(undefined)]]), 'NVDA', {});
    expect(none.body.tokens[0].issuer).toBe('');
    const old = await get(table([[re('market_chart'), { prices: [[1765400000000, 180.1]] }]]));
    expect(old.body.chart).toEqual([]);
  });

  it('an empty rwa_mints table still works from the asset document; an unknown symbol is 404 rwa_not_found, not 500', async () => {
    const empty = await get(table(), 'NVDA', { rwa: memRwa([]) });
    expect(empty.status).toBe(200);
    expect(empty.body.tokens.map((t: { mint: string }) => t.mint)).toEqual([RWA_MINT]);
    const none = await get(table(), 'ZZZZ', { rwa: memRwa([]) });
    expect([none.status, none.body.error.code]).toEqual([404, 'rwa_not_found']);
    expect((await get(table(), 'NVDA', {})).status).toBe(200); // no allow-list configured at all
  });

  it('a throwing allow-list falls back to the asset document', async () => {
    const r = await get(table(), 'nvidia', { rwa: { byMint: async () => null, byAsset: async () => { throw new Error('db down'); } } });
    expect([r.status, r.body.tokens.length]).toEqual([200, 1]);
  });

  it('failures: list down and nothing known is 502; asset down is 502; a failed chart only empties the chart; multi down leaves prices null', async () => {
    expect((await get(table([[re('rwas/list'), 500]]), 'ZZZZ', { rwa: memRwa([]) })).status).toBe(502);
    expect((await get(table([[re('rwas/nvidia\\?'), 500]]))).status).toBe(502);
    const noChart = await get(table([[re('market_chart'), 500]]));
    expect([noChart.status, noChart.body.chart]).toEqual([200, []]);
    const noMulti = await get(table([[re('tokens/multi'), 500]]));
    expect(noMulti.body.tokens[0]).toMatchObject({ priceUsd: null, premiumPct: null, topPoolReserveUsd: null });
  });

  it('input and auth: bad query 400, no key 503, no token 401, slow list does not hang', async () => {
    expect((await get(table(), 'a'.repeat(40))).status).toBe(400);
    expect((await getJson(appWith(table(), {}, false).app, '/v1/xray/rwa/NVDA')).status).toBe(503);
    expect((await getJson(appWith(table()).app, '/v1/xray/rwa/NVDA', null)).status).toBe(401);
    expect((await get(table([[re('rwas/list'), 'hang']]), 'ZZZZ', { rwa: memRwa([]), budgetMs: 100 })).status).toBe(502);
  });
});

describe('marketClosed (NYSE calendar)', () => {
  const at = (s: string) => marketClosed(Date.parse(s));
  it('open during the regular session, closed outside it, on weekends, holidays and after an early close', () => {
    expect(at('2026-12-14T15:00:00Z')).toBe(false); // Monday 10:00 New York
    expect(at('2026-12-14T21:30:00Z')).toBe(true); // 16:30
    expect(at('2026-12-14T14:00:00Z')).toBe(true); // 09:00
    expect(at('2026-12-12T15:00:00Z')).toBe(true); // Saturday
    expect(at('2026-12-25T15:00:00Z')).toBe(true); // Christmas
    expect(at('2026-11-27T17:00:00Z')).toBe(false); // 12:00, early-close day
    expect(at('2026-11-27T18:30:00Z')).toBe(true); // 13:30, after the early close
  });
});

describe('rwa multi batches', () => {
  it('tokens/multi is chunked to at most 50 addresses', async () => {
    const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    const rows = Array.from({ length: 51 }, (_, i) => ({ ...row, mint: `${'2'.repeat(31)}${B58[i]}` }));
    const { app, urls } = appWith(table(), { rwa: memRwa(rows) });
    expect((await getJson(app, '/v1/xray/rwa/NVDA')).status).toBe(200);
    const calls = urls.filter((u) => u.includes('tokens/multi'));
    expect(calls.map((u) => /multi\/([^?]*)/.exec(u)![1]!.split(',').length).sort()).toEqual([2, 50]); // 52 mints: 51 rows + the API token
  });
});
