// ADR-0024 fields of the deep token, ticker and RWA answers: each is filled from hand-made answers (figures computed by hand),
// left out or null by its rule, and a failed new call never changes the fields that were there before.
import { routes } from '@scry/shared';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from '../testdb.js';
import { xrayVerdicts } from '../db/schema.js';
import { topCalls, DEV, MINT, TOKEN, bearer, NOW, OTHER, RWA_MINT, TX, WALLET, addr, ago, appWith, getJson, infoDoc, memRwa, multiDoc, ohlcvDoc, searchDoc, withOver, type Table } from './testkit.js';
import { change24hFromChart, rwaVerdict } from './rwa.verdict.js';
import { liveFlowOf } from './flow.js';

const re = (s: string) => new RegExp(s);
const WSOL = addr(3);
const USDC = addr(4);
const deep = async (over: Table = [], x: Parameters<typeof appWith>[1] = {}) => {
  const { app, urls } = appWith(withOver(over), x);
  return { ...(await getJson(app, `/v1/xray/token/${MINT}/deep`)), urls };
};
/** A trade of MINT: `buy` pays `paid` of `with` for it, `sell` receives `paid` of `with`. */
const trade = (side: 'buy' | 'sell', usd: number | null, secAgo: number, o: { with?: string; paid?: number; from?: string; hash?: string } = {}) => ({ attributes: {
  kind: side, tx_hash: o.hash ?? `${TX}${secAgo}`, tx_from_address: o.from ?? addr(0), block_timestamp: ago(secAgo), volume_in_usd: usd === null ? null : String(usd),
  from_token_address: side === 'buy' ? (o.with ?? WSOL) : MINT, to_token_address: side === 'buy' ? MINT : (o.with ?? WSOL),
  from_token_amount: String(side === 'buy' ? (o.paid ?? 1) : 100), to_token_amount: String(side === 'buy' ? 100 : (o.paid ?? 1)) } });
const flowDoc = (rows: unknown[]) => ({ data: rows });
const poolOf = (m?: string) => (m === OTHER ? addr(6) : addr(5));
const PT = /\/pools\/[^/]+\/trades(\?|$)/;
const T = new RegExp(`/tokens/${MINT}/trades`);

describe('deep token: price1h', () => {
  it('close prices of the last hour, oldest first; candles older than an hour are dropped', async () => {
    const r = await deep([[re('ohlcv/minute'), ohlcvDoc([[1, 0.51], [2, 0.5], [61, 0.4]])]]);
    expect(r.body.token.price1h).toEqual([[NOW - 120_000, 0.5], [NOW - 60_000, 0.51]]);
    routes.xrayTokenDeep.response.parse(r.body);
  });
  it('at most 60 points: the newest 60 of 61 candles inside the hour', async () => {
    const r = await deep([[re('ohlcv/minute'), ohlcvDoc(Array.from({ length: 61 }, (_, i): [number, number] => [i, 1 + i]))]]);
    expect(r.body.token.price1h).toHaveLength(60);
    expect(r.body.token.price1h[59]).toEqual([NOW, 1]);
    expect(r.body.token.price1h[0]).toEqual([NOW - 59 * 60_000, 60]);
  });
  it('one call for the top pool, priced for this token in USD; none without a pool', async () => {
    const r = await deep();
    const calls = r.urls.filter((u) => u.includes('ohlcv'));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(new RegExp(`/pools/[^/]+/ohlcv/minute\\?aggregate=1&currency=usd&limit=60&token=${MINT}`));
    const none = await deep([[new RegExp(`/tokens/${MINT}\\?`), { data: { attributes: { name: 'Giga', symbol: 'GIGA', price_usd: '0.5' } }, included: [] }]]);
    expect(none.urls.filter((u) => u.includes('ohlcv'))).toHaveLength(0);
    expect(none.body.token).not.toHaveProperty('price1h');
  });
  it('a failed, empty or malformed candle answer leaves price1h out and every other field exactly as it was', async () => {
    const ok = await deep();
    for (const doc of [500, ohlcvDoc([]), ohlcvDoc([[90, 1]]), { data: [null] }]) {
      const r = await deep([[re('ohlcv/minute'), doc]]);
      expect(r.status).toBe(200);
      expect(r.body.token).not.toHaveProperty('price1h');
      const { price1h: _a, ...a } = ok.body.token; const { price1h: _b, ...b } = r.body.token; void _a; void _b;
      expect(b).toEqual(a);
      expect(r.body.verdict).toEqual(ok.body.verdict);
      expect(r.body.liveFlow).toEqual(ok.body.liveFlow);
    }
  });
});

describe('deep token: liveFlow', () => {
  it('buyShare is buy USD over total USD of the trades read; trades are the 20 newest, newest first', async () => {
    // buys 100 + 300, sells 100 + 100: share = 400 / 600
    const rows = [trade('buy', 100, 300), trade('sell', 100, 200), trade('buy', 300, 100), trade('sell', 100, 400)];
    const r = await deep([[T, flowDoc(rows)]]);
    expect(r.body.liveFlow.buyShare).toBeCloseTo(400 / 600, 10);
    expect(r.body.liveFlow.trades.map((t: { txHash: string }) => t.txHash)).toEqual([100, 200, 300, 400].map((s) => `${TX}${s}`));
    expect(r.body.liveFlow.trades[0]).toEqual({ side: 'buy', mint: MINT, symbol: 'GIGA', amountSol: 1, valueUsd: 300, trader: addr(0), txHash: `${TX}100`, at: ago(100) });
    routes.xrayTokenDeep.response.parse(r.body);
  });
  it('the share is over all trades read, the list only the 20 newest', async () => {
    const rows = [...Array.from({ length: 20 }, (_, i) => trade('sell', 10, 10 + i)), trade('buy', 800, 500)]; // 800 / 1000 although the buy is the oldest
    const r = await deep([[T, flowDoc(rows)]]);
    expect(r.body.liveFlow.buyShare).toBeCloseTo(0.8, 10);
    expect(r.body.liveFlow.trades).toHaveLength(20);
    expect(r.body.liveFlow.trades.every((t: { side: string }) => t.side === 'sell')).toBe(true);
  });
  it('amountSol only when the other side is wSOL; the side comes from the token, not from `kind`', async () => {
    const rows = [trade('buy', 10, 10, { with: USDC, paid: 10 }), trade('sell', 20, 20, { paid: 0.25 }), { attributes: { ...trade('buy', 5, 30).attributes, kind: 'sell' } }];
    const r = await deep([[T, flowDoc(rows)]]);
    expect(r.body.liveFlow.trades.map((t: { side: string; amountSol: number | null }) => [t.side, t.amountSol])).toEqual([['buy', null], ['sell', 0.25], ['buy', 1]]);
  });
  it('trades without a USD value are listed but not in the share; a trade of another pair, or without a trader, is skipped; nothing usable leaves it out', async () => {
    const odd = { attributes: { ...trade('buy', 5, 5).attributes, from_token_address: USDC, to_token_address: WSOL } };
    const noTrader = { attributes: { ...trade('buy', 5, 6).attributes, tx_from_address: 'not an address' } };
    const r = await deep([[T, flowDoc([trade('buy', null, 40), trade('sell', 50, 50), trade('buy', 50, 60), odd, noTrader])]]);
    expect(r.body.liveFlow.buyShare).toBe(0.5);
    expect(r.body.liveFlow.trades).toHaveLength(3);
    expect(r.body.liveFlow.trades[0].valueUsd).toBeNull();
    for (const rows of [[odd, noTrader], [trade('buy', null, 5)]]) expect((await deep([[T, flowDoc(rows)]])).body).not.toHaveProperty('liveFlow');
  });
  it('no trades at all is null; a failed or malformed read leaves it out; the rest of the answer still arrives', async () => {
    expect((await deep()).body.liveFlow).toBeNull();
    for (const doc of [500, { nope: 1 }]) {
      const r = await deep([[T, doc]]);
      expect(r.status).toBe(200);
      expect(r.body).not.toHaveProperty('liveFlow');
      expect(r.body.token.price1h).toBeDefined();
    }
  });
  it('one call to the token trades serves the rules and the flow; with no creator address the flow still reads it, once', async () => {
    const withDev = await deep([[T, flowDoc([trade('buy', 10, 10)])]]);
    expect(withDev.urls.filter((u) => T.test(u))).toHaveLength(1);
    const noDev = await deep([[re('/info(\\?|$)'), infoDoc({ developer_address: null })], [T, flowDoc([trade('buy', 10, 10)])]]);
    expect(noDev.urls.filter((u) => T.test(u))).toHaveLength(1);
    expect(noDev.body.liveFlow.buyShare).toBe(1);
  });
  it('the quick X-Ray path makes no new call and gets no new field', async () => {
    const { app, urls } = appWith(withOver([]));
    const r = await getJson(app, `/v1/xray/token/${MINT}`);
    expect(r.status).toBe(200);
    expect(urls).toHaveLength(3); // info, market, top_traders prefetch
    expect(topCalls(urls)).toHaveLength(1);
    expect(urls.some((u) => /ohlcv|trades/.test(u))).toBe(false);
    expect(r.body).not.toHaveProperty('liveFlow');
    expect(r.body.token).not.toHaveProperty('price1h');
  });
  it('calls of a healthy deep X-Ray: 12 before, 13 after (one more: the minute candles)', async () => {
    expect((await deep()).urls).toHaveLength(13);
  });
  it('liveFlowOf: share 0 when only sells, undefined for a non-list answer', () => {
    expect(liveFlowOf(flowDoc([trade('sell', 10, 5)]), MINT, null)).toMatchObject({ buyShare: 0 });
    expect(liveFlowOf({ data: 'x' }, MINT, null)).toBeUndefined();
    void DEV;
  });
});

describe('ticker: note', () => {
  const ticker = async (rows: Parameters<typeof searchDoc>[0], coin = true, x: Parameters<typeof appWith>[1] = {}, verified = true) => {
    const t: Table = [[re(`/tokens/${OTHER}/info`), infoDoc({ gt_verified: verified, coingecko_coin_id: verified && coin ? 'giga-2' : null, holders: { count: verified ? 50_000 : 120 } })], [re('/info'), infoDoc({ holders: { count: 120 } })],
      [re('tokens/multi'), multiDoc(rows.map((r) => ({ a: r.a })))], [re('search/pools'), searchDoc(rows)], [re('rwas/list'), []]];
    return getJson(appWith(t, x).app, '/v1/xray/ticker/GIGA');
  };
  const orig = { a: OTHER, coin: 'giga-2', reserve: 2_500_000, ageSec: 86_400 * 80 };
  it('original listed, clone younger than 72 hours (with hours), older clone', async () => {
    const r = await ticker([orig, { a: MINT, ageSec: 5 * 3600 }, { a: addr(1), reserve: 10, ageSec: 100 * 3600 }]);
    expect(r.body.canonical.note).toEqual({ key: 'note.ticker_listed', params: {} });
    const byAddr = (a: string) => r.body.clones.find((c: { address: string }) => c.address === a);
    expect(byAddr(MINT).note).toEqual({ key: 'note.ticker_clone_new', params: { hours: 5 } });
    expect(byAddr(addr(1)).note).toEqual({ key: 'note.ticker_clone', params: {} });
  });
  it('an original not listed on CoinGecko; ambiguous ranking says nothing', async () => {
    const r = await ticker([{ ...orig, coin: null }, { a: MINT, ageSec: 3600 }], false);
    expect(r.body.canonical.note.key).toBe('note.ticker_original');
    const amb = await ticker([{ a: MINT, coin: 'a', reserve: 1e6 }, { a: OTHER, coin: 'b', reserve: 1e6 }], true, {}, false);
    expect(amb.body.ambiguous).toBe(true);
    expect(amb.body.canonical).not.toHaveProperty('note');
    expect(amb.body.clones[0]).not.toHaveProperty('note');
  });
  it('without a database the level is left out (not guessed)', async () => {
    const r = await ticker([orig, { a: MINT }]);
    expect(r.body.canonical).not.toHaveProperty('level');
  });
});

const DB = process.env.SCRY_TEST_DATABASE_URL;
describe.skipIf(!DB)('ticker: level from stored verdicts (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>;
  let db: PostgresJsDatabase;
  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); });
  afterAll(async () => { await tdb.drop(); });
  const put = (mint: string, level: string, minAgo: number) => db.insert(xrayVerdicts).values({
    mint, level, score: 50, payload: {}, hash: `${mint}-${level}-${minAgo}`, rulesVersion: 'r1', createdAt: new Date(NOW - minAgo * 60_000),
  });
  const orig = { a: OTHER, coin: 'giga-2', reserve: 2_500_000, ageSec: 86_400 * 80 };
  const run = async (x: Parameters<typeof appWith>[1]) => {
    const t: Table = [[re('/info'), infoDoc()], [re('tokens/multi'), multiDoc([{ a: MINT }, { a: OTHER }, { a: addr(1) }, { a: addr(2) }])],
      [re('search/pools'), searchDoc([orig, { a: MINT }, { a: addr(1), reserve: 5 }, { a: addr(2), reserve: 4 }])], [re('rwas/list'), []]];
    const { app, urls } = appWith(t, x);
    return { ...(await getJson(app, '/v1/xray/ticker/GIGA')), urls };
  };
  it('newest verdict of the last hour; older than an hour or none is null; same CoinGecko calls as without the database', async () => {
    await put(OTHER, 'CLEAN', 2 * 60); // only a two-hour-old verdict: null
    await put(MINT, 'CLEAN', 50); // older one of the mint
    await put(MINT, 'CAUTION', 10); // newest wins
    const r = await run({ db });
    const plain = await run({});
    expect(r.status).toBe(200);
    expect(r.body.canonical.level).toBeNull();
    expect(r.body.clones.find((c: { address: string }) => c.address === MINT).level).toBe('CAUTION');
    expect(r.body.clones.find((c: { address: string }) => c.address === addr(1)).level).toBeNull();
    routes.xrayTicker.response.parse(r.body);
    expect(plain.body.canonical).not.toHaveProperty('level');
    expect(r.urls).toEqual(plain.urls); // the level makes no CoinGecko call
    expect(r.urls.length).toBeGreaterThan(0);
  });
  const levelOf = async (a: string) => (await run({ db })).body.clones.find((c: { address: string }) => c.address === a).level;
  it('the newest verdict decides even when an older one is fresh and has another level', async () => {
    await put(addr(2), 'DANGER', 40); // older, inside the hour
    await put(addr(2), 'CLEAN', 5); // newer
    expect(await levelOf(addr(2))).toBe('CLEAN');
  });
  it('a verdict exactly one hour old still counts; one second older does not', async () => {
    await put(addr(1), 'DANGER', 60);
    expect(await levelOf(addr(1))).toBe('DANGER');
    await tdb.pg`delete from xray_verdicts where mint = ${addr(1)}`;
    await put(addr(1), 'DANGER', 60 + 1 / 60); // one second past the hour
    expect(await levelOf(addr(1))).toBeNull();
  });
  it('a failing database read leaves level out', async () => {
    const bad = new Proxy(db, { get: (t, p, r) => (p === 'selectDistinctOn' ? () => { throw new Error('db down'); } : Reflect.get(t, p, r)) });
    const r = await run({ db: bad });
    expect(r.status).toBe(200);
    expect(r.body.canonical).not.toHaveProperty('level');
  });
});

describe('RWA: verdict', () => {
  const assetDoc = (extra: Record<string, unknown> = {}, tokens: unknown[] = [{ platforms: { solana: RWA_MINT }, issuer_details: { id: 'x', name: 'xStocks' }, symbol: 'nvdax' }]) => ({ name: 'NVIDIA', symbol: 'nvda', tokenized_market_data: { current_price: 100, ...extra }, tokens });
  const multi = (rows: Array<{ a?: string; price?: number | null; reserve?: number | null; pool?: boolean }>) => ({
    data: rows.map((r) => ({ attributes: { address: r.a ?? RWA_MINT, price_usd: r.price === null ? null : String(r.price ?? 100) }, relationships: { top_pools: { data: r.pool === false ? [] : [{ id: `solana_${poolOf(r.a)}` }] } } })),
    included: rows.filter((r) => r.pool !== false).map((r) => ({ id: `solana_${poolOf(r.a)}`, type: 'pool', attributes: r.reserve === null ? {} : { reserve_in_usd: String(r.reserve ?? 1_000_000) } })),
  });
  const rwa = async (over: Table = [], x: Parameters<typeof appWith>[1] = { rwa: memRwa([]) }, q = '') => {
    const t: Table = [...over, [re('rwas/list'), [{ id: 'nvidia', symbol: 'NVDA' }]], [re('rwas/nvidia/market_chart'), { tokenized_prices: [] }], [re('rwas/nvidia\\?'), assetDoc()], [re('tokens/multi'), multi([{}])], [PT, flowDoc([])]];
    const { app, urls } = appWith(t, x);
    return { ...(await getJson(app, `/v1/xray/rwa/NVDA${q}`)), urls };
  };
  const verdictOf = async (price: number | null, reserve: number | null, pool = true) =>
    (await rwa([[re('tokens/multi'), multi([{ price, reserve, pool }])]])).body.verdict;

  it('clean: 100, CLEAN, headline.rwa_clean (a closed market is no penalty: the test clock is a Saturday)', async () => {
    const r = await rwa();
    expect(r.body.marketClosed).toBe(true);
    expect(r.body.verdict).toEqual({ level: 'CLEAN', score: 100, headline: { key: 'headline.rwa_clean', params: {} }, computedBy: 'SCRY' });
    routes.xrayRwa.response.parse(r.body);
  });
  it('premium alone: >= 15% -65, >= 5% -25, below nothing; a discount counts the same', async () => {
    expect(await verdictOf(115, 1e6)).toMatchObject({ score: 35, level: 'DANGER', headline: { key: 'headline.rwa_premium', params: { pct: 15 } } });
    expect(await verdictOf(84, 1e6)).toMatchObject({ score: 35, level: 'DANGER', headline: { key: 'headline.rwa_premium', params: { pct: -16 } } });
    expect(await verdictOf(105, 1e6)).toMatchObject({ score: 75, level: 'CLEAN', headline: { key: 'headline.rwa_premium', params: { pct: 5 } } });
    expect(await verdictOf(104.99, 1e6)).toMatchObject({ score: 100, headline: { key: 'headline.rwa_clean' } });
  });
  it('liquidity alone: no pool -40, reserve < 5000 -40, < 50000 -25, from 50000 nothing', async () => {
    expect(await verdictOf(100, null, false)).toMatchObject({ score: 60, level: 'CAUTION', headline: { key: 'headline.rwa_no_pool', params: {} } });
    expect(await verdictOf(100, 4999)).toMatchObject({ score: 60, headline: { key: 'headline.rwa_thin_liquidity', params: { usd: 4999 } } });
    expect(await verdictOf(100, 5000)).toMatchObject({ score: 75, headline: { key: 'headline.rwa_thin_liquidity', params: { usd: 5000 } } });
    expect(await verdictOf(100, 49_999)).toMatchObject({ score: 75, level: 'CLEAN' });
    expect(await verdictOf(100, 50_000)).toMatchObject({ score: 100 });
  });
  it('combined: penalties add, the larger one names the headline, a tie names the premium, the score floors at 0', async () => {
    expect(await verdictOf(120, 4000)).toMatchObject({ score: 0, level: 'DANGER', headline: { key: 'headline.rwa_premium', params: { pct: 20 } } });
    expect(await verdictOf(106, 4000)).toMatchObject({ score: 35, level: 'DANGER', headline: { key: 'headline.rwa_thin_liquidity', params: { usd: 4000 } } });
    expect(await verdictOf(106, 20_000)).toMatchObject({ score: 50, level: 'CAUTION', headline: { key: 'headline.rwa_premium', params: { pct: 6 } } });
    expect(await verdictOf(106, null, false)).toMatchObject({ score: 35, headline: { key: 'headline.rwa_no_pool' } });
  });
  it('the most liquid Solana token is judged, not the first', async () => {
    const two = [{ platforms: { solana: RWA_MINT }, symbol: 'a' }, { platforms: { solana: OTHER }, symbol: 'b' }];
    const r = await rwa([[re('rwas/nvidia\\?'), assetDoc({}, two)], [re('tokens/multi'), multi([{ a: RWA_MINT, price: 100, reserve: 4000 }, { a: OTHER, price: 130, reserve: 900_000 }])]]);
    expect(r.body.verdict).toMatchObject({ score: 35, headline: { key: 'headline.rwa_premium', params: { pct: 30 } } });
  });
  it('null: no Solana token; green needs both inputs known; CAUTION/DANGER from the known input alone stand', async () => {
    const none = await rwa([[re('rwas/nvidia\\?'), assetDoc({}, [{ platforms: { ethereum: '0xabc' } }])]]);
    expect(none.body.tokens).toEqual([]);
    expect(none.body.verdict).toBeNull();
    expect((await rwa([[re('tokens/multi'), 500]])).body.verdict).toBeNull();
    expect(await verdictOf(null, null)).toBeNull(); // pool listed, no price, no reserve
    expect(await verdictOf(null, 1e6)).toBeNull(); // premium unknown, deep pool: would be green
    expect(await verdictOf(100, null)).toBeNull(); // premium 0, reserve unknown
    expect(await verdictOf(106, null)).toBeNull(); // premium 6% (75, CLEAN), reserve unknown
    expect(await verdictOf(null, 4000)).toMatchObject({ score: 60, level: 'CAUTION', headline: { key: 'headline.rwa_thin_liquidity' } });
    expect(await verdictOf(null, null, false)).toMatchObject({ score: 60, level: 'CAUTION', headline: { key: 'headline.rwa_no_pool' } }); // "no pool" is a known answer
    expect(await verdictOf(120, null)).toMatchObject({ score: 35, level: 'DANGER', headline: { key: 'headline.rwa_premium' } });
  });
  it('rwaVerdict: unit', () => {
    expect(rwaVerdict(undefined)).toBeNull();
    expect(rwaVerdict({ premiumPct: 0, reserveUsd: 1e6, noPool: false })!.score).toBe(100);
    expect(rwaVerdict({ premiumPct: null, reserveUsd: 1e6, noPool: false })).toBeNull();
    expect(rwaVerdict({ premiumPct: 0, reserveUsd: null, noPool: false })).toBeNull();
  });
});

describe('RWA: change24hPct, backing, redeemable, personal, liveFlow, sources', () => {
  const asset = (md: Record<string, unknown>) => ({ name: 'NVIDIA', symbol: 'nvda', tokenized_market_data: { current_price: 100, ...md }, tokens: [{ platforms: { solana: RWA_MINT }, symbol: 'nvdax' }] });
  const multi = { data: [{ attributes: { address: RWA_MINT, price_usd: '100' }, relationships: { top_pools: { data: [{ id: `solana_${addr(5)}` }] } } }], included: [{ id: `solana_${addr(5)}`, type: 'pool', attributes: { reserve_in_usd: '1000000' } }] };
  const H = 3_600_000;
  const base = (over: Table = []): Table => [...over, [re('rwas/list'), [{ id: 'nvidia', symbol: 'NVDA' }]], [re('market_chart'), { tokenized_prices: [] }], [re('rwas/nvidia\\?'), asset({})], [re('tokens/multi'), multi], [PT, flowDoc([])]];
  /** By default the request carries the session JWT of the wallet named in `q` (the connected wallet); `as` overrides it. */
  const run = async (t: Table, q = '', as?: Record<string, string>) => {
    const { app, urls } = appWith(t, { rwa: memRwa([]) });
    const w = /wallet=([1-9A-HJ-NP-Za-km-z]{32,44})/.exec(q)?.[1];
    return { ...(await getJson(app, `/v1/xray/rwa/NVDA${q}`, TOKEN, as ?? (w ? { authorization: await bearer(w) } : ({} as Record<string, string>)))), urls };
  };
  const chart = (pts: Array<[number, number]>) => [re('market_chart'), { tokenized_prices: pts }] as [RegExp, unknown];

  it('change24hPct: the API field first, even when the chart disagrees', async () => {
    const r = await run(base([[re('rwas/nvidia\\?'), asset({ price_change_percentage_24h: 0.95391 })], chart([[NOW - 24 * H, 50], [NOW, 100]])]));
    expect(r.body.change24hPct).toBe(0.95391);
  });
  it('without the API field: newest chart point against the point 24 h earlier; 23 to 25 hours old only; else null', async () => {
    expect((await run(base([chart([[NOW - 24 * H, 100], [NOW - 10 * H, 101], [NOW, 102.5]])]))).body.change24hPct).toBe(2.5);
    expect((await run(base([chart([[NOW - 23 * H, 200], [NOW, 190]])]))).body.change24hPct).toBe(-5);
    expect((await run(base([chart([[NOW - 22 * H, 100], [NOW, 110]])]))).body.change24hPct).toBeNull(); // only 22 hours of history
    expect((await run(base([chart([[NOW - 48 * H, 100], [NOW, 110]])]))).body.change24hPct).toBeNull(); // the base would be a 2 day change
    expect((await run(base([[re('market_chart'), 500]]))).body.change24hPct).toBeNull();
    expect(change24hFromChart([])).toBeNull();
    expect(change24hFromChart([[NOW - 24 * H, 0], [NOW, 1]])).toBeNull();
  });
  it('backing and redeemable are null: the rwas/{id} answer has no explicit field for them', async () => {
    const r = await run(base());
    expect(r.body.backing).toBeNull();
    expect(r.body.redeemable).toBeNull();
  });
  const bal = (rows: Array<[string, number, number | null]>) => ({ data: { attributes: { balances: rows.map(([a, b, v]) => ({ address: a, symbol: 'X', balance: String(b), value_usd: v === null ? null : String(v) })) } } });
  it('personal: with wallet, the wallet holdings of the asset Solana tokens (one more call); empty list when none; no wallet, no field, no call', async () => {
    const t = base([[re('/wallets/.+/balances'), bal([[RWA_MINT, 2.5, 450], [OTHER, 9, 3]])]]);
    const r = await run(t, `?wallet=${WALLET}`);
    expect(r.body.personal).toEqual({ holdings: [{ mint: RWA_MINT, amount: 2.5, valueUsd: 450 }] });
    expect(r.urls.filter((u) => u.includes('/balances'))).toHaveLength(1);
    expect(r.urls).toHaveLength(6);
    routes.xrayRwa.response.parse(r.body);
    expect((await run(base([[re('/wallets/.+/balances'), bal([[OTHER, 9, 3]])]]), `?wallet=${WALLET}`)).body.personal).toEqual({ holdings: [] });
    const none = await run(t);
    expect(none.body).not.toHaveProperty('personal');
    expect(none.urls).toHaveLength(5);
    expect(none.urls.some((u) => u.includes('/wallets/'))).toBe(false);
  });
  it('personal: an unpriced holding has valueUsd null; a failed read is null and the old fields are exactly as without the wallet', async () => {
    expect((await run(base([[re('/wallets/.+/balances'), bal([[RWA_MINT, 1, null]])]]), `?wallet=${WALLET}`)).body.personal).toEqual({ holdings: [{ mint: RWA_MINT, amount: 1, valueUsd: null }] });
    const failed = await run(base([[re('/wallets/.+/balances'), 500]]), `?wallet=${WALLET}`);
    const plain = await run(base());
    expect(failed.status).toBe(200);
    expect(failed.body.personal).toBeNull();
    const { personal: _p, ...rest } = failed.body; void _p;
    expect(rest).toEqual(plain.body);
  });
  it('personal only for the connected wallet: no JWT, or the JWT of another wallet, makes no balance call and leaves personal out', async () => {
    const t = base([[re('/wallets/.+/balances'), bal([[RWA_MINT, 2.5, 450]])]]);
    for (const as of [{} as Record<string, string>, { authorization: await bearer(OTHER) }]) {
      const r = await run(t, `?wallet=${WALLET}`, as);
      expect(r.status).toBe(200);
      expect(r.body).not.toHaveProperty('personal');
      expect(r.urls.some((u) => u.includes('/wallets/'))).toBe(false);
      expect(r.urls).toHaveLength(5);
    }
  });
  it('a wallet that is not an address is 400', async () => {
    expect((await run(base(), '?wallet=nope')).status).toBe(400);
  });
  it('calls of an RWA X-Ray: 4 before, 5 now (+ pool trades), 6 with wallet', async () => {
    expect((await run(base())).urls).toHaveLength(5);
  });
  const ep = (b: Record<string, any>): string[] => (b.sources as Array<{ endpoint: string }>).map((s) => s.endpoint).sort(); // eslint-disable-line @typescript-eslint/no-explicit-any
  it('liveFlow: the top pool of the most liquid token, one read of pools/{pool}/trades; share and rows from the token side', async () => {
    const rows = [trade('buy', 300, 100, { hash: 'h1' }), trade('sell', 100, 200, { hash: 'h2' })].map((r) => ({ ...r, attributes: { ...r.attributes, from_token_address: r.attributes.from_token_address === MINT ? RWA_MINT : r.attributes.from_token_address, to_token_address: r.attributes.to_token_address === MINT ? RWA_MINT : r.attributes.to_token_address } }));
    const r = await run(base([[PT, flowDoc(rows)]]));
    expect(r.urls.filter((u) => PT.test(u))).toEqual([`/onchain/networks/solana/pools/${addr(5)}/trades`]);
    expect(r.body.liveFlow.buyShare).toBe(0.75);
    expect(r.body.liveFlow.trades.map((t: { side: string; mint: string; amountSol: number | null }) => [t.side, t.mint, t.amountSol])).toEqual([['buy', RWA_MINT, 1], ['sell', RWA_MINT, 1]]);
    routes.xrayRwa.response.parse(r.body);
  });
  it('liveFlow: null with no trades and with no pool (no call); left out when the read failed', async () => {
    expect((await run(base())).body.liveFlow).toBeNull();
    const nopool = await run(base([[re('tokens/multi'), { data: [{ attributes: { address: RWA_MINT, price_usd: '100' }, relationships: { top_pools: { data: [] } } }] }]]));
    expect(nopool.body.liveFlow).toBeNull();
    expect(nopool.urls.some((u) => PT.test(u))).toBe(false);
    const failed = await run(base([[PT, 500]]));
    expect(failed.status).toBe(200);
    expect(failed.body).not.toHaveProperty('liveFlow');
  });
  it('sources gain the endpoint of each new field that arrived (pool trades, wallet balances); a failed call is not listed; old fields unchanged', async () => {
    const plain = await run(base());
    expect(ep(plain.body)).toEqual(['onchain/networks/solana/pools/{pool}/trades', 'onchain/networks/solana/tokens/multi/{a,b}', 'rwas/list', 'rwas/{id}/market_chart', 'rwas/{id}'].sort());
    const withW = await run(base([[re('/wallets/.+/balances'), bal([[RWA_MINT, 1, 1]])]]), `?wallet=${WALLET}`);
    expect(ep(withW.body)).toEqual([...ep(plain.body), 'onchain/wallets/{w}/balances'].sort());
    const bad = await run(base([[PT, 500], [re('/wallets/.+/balances'), 500]]), `?wallet=${WALLET}`);
    expect(ep(bad.body)).toEqual(ep(plain.body).filter((e) => !e.endsWith('/trades')));
    for (const k of ['query', 'asset', 'aggregatedPriceUsd', 'marketClosed', 'tokens', 'chart', 'verdict', 'change24hPct']) expect(bad.body[k]).toEqual(plain.body[k]);
  });
});
