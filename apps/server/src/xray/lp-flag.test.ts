// R07 on the fast path (scry-9t0.98): the Discover feed owns the fact. The feed writes a record per mint it shows; the fast verdict reads it.
// A manual clock drives the client, its cache (TTL honoured) and the feed; no network.
import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../api/app.js';
import type { AuthDeps } from '../auth/index.js';
import { CgClient, CreditGovernor, type CgCache } from '../cg/client.js';
import { LP_WINDOW_SEC } from '../discover/discover.config.js';
import { lpDumps } from '../discover/filters.js';
import { liqDoc, pool, poolsDoc, tokenInc } from '../discover/fixtures.js';
import { emptyStore } from '../discover/store.js';
import { topCalls, MINT, NOW, POOL, TOKEN, fake, healthy, infoDoc, iso, marketDoc, memRwa, splMint, withOver, type Table, memRedis } from './testkit.js';

const OTHER_POOL = 'Cb5WLA8BdUNvXxML7cFzWvWnSFFC9pc6x3xyTZxmyRHH';
const auth = { installExists: async (t: string) => t === TOKEN, jwtKey: generateKeyPairSync('ed25519').privateKey, redis: memRedis(), prefix: 't:' } as unknown as AuthDeps;
const min = 60_000;

function world(table: Table, o: { hangNoteWrites?: boolean } = {}) {
  let clock = NOW;
  const store = new Map<string, { v: string; until: number }>();
  const sets: Array<[string, number]> = [];
  const cache: CgCache = {
    get: async (k) => { const e = store.get(k); return e && e.until > clock ? e.v : null; },
    set: async (k, v, _m, ttl) => { if (o.hangNoteWrites && k.includes('note:lp:')) return new Promise(() => {}); sets.push([k, ttl]); store.set(k, { v, until: clock + ttl }); },
  };
  const f = fake(table);
  const cg = new CgClient({ apiKey: 'k', cache, governor: new CreditGovernor(100_000), fetch: f.fetch, sleep: async () => {}, now: () => clock });
  const app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth, cg, xray: { now: () => clock, mintAccount: splMint, rwa: memRwa([]) } });
  const feed = () => lpDumps({ cg, store: emptyStore, dexIds: {}, now: () => clock });
  const get = async (url: string) => {
    const r = await app.inject({ method: 'GET', url, headers: { 'x-install-token': TOKEN } });
    return { status: r.statusCode, body: r.json() as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  return { cg, urls: f.urls, sets, feed, fast: () => get(`/v1/xray/token/${MINT}`), deep: () => get(`/v1/xray/token/${MINT}/deep`), advance: (ms: number) => { clock += ms; }, now: () => clock };
}
const ev = (usd: number, secAgo: number) => liqDoc([{ usd: String(usd), ts: iso(NOW - secAgo * 1000) }]);
const megafilter = (reserve: string, address = POOL) => poolsDoc([pool(MINT, { dex: 'pumpswap', address, reserve })], [tokenInc(MINT, 'GIGA')]);
/** The tables: the feed's two documents, then the token's own. `market` overrides the market document. */
const table = (o: { reserve?: string; events?: unknown; market?: unknown; mega?: unknown } = {}): Table => withOver([
  [/megafilter/, o.mega ?? megafilter(o.reserve ?? '60000')],
  [/liquidity_events/, o.events ?? ev(60_000, 600)],
  [/\/info(\?|$)/, infoDoc()],
  [new RegExp(`/tokens/${MINT}\\?`), o.market ?? marketDoc()],
]);
const r07 = (b: Record<string, any>) => (b.verdict.facts as Array<Record<string, any>>).filter((x) => x.rule === 'R07'); // eslint-disable-line @typescript-eslint/no-explicit-any

afterEach(() => { vi.useRealTimers(); });

describe('the feed writes a record per mint it shows', () => {
  it('key and lifetime: LP_WINDOW_SEC, only for the shown mint, nothing for a feed that shows nothing', async () => {
    const w = world(table());
    await w.feed();
    const notes = w.sets.filter(([k]) => k.includes('note:lp:'));
    expect(notes).toEqual([[`cg:note:lp:${MINT}`, LP_WINDOW_SEC * 1000]]);
    const none = world(table({ events: ev(100, 600) }));
    await none.feed();
    expect(none.sets.filter(([k]) => k.includes('note:lp:'))).toEqual([]);
  });
});

describe('the feed record: write details', () => {
  it('a write that never settles does not hold the feed: it answers within the bound', async () => {
    const w = world(table(), { hangNoteWrites: true });
    const t0 = Date.now();
    const feed = await w.feed();
    expect(Date.now() - t0).toBeLessThan(2000); // the bound is CACHE_READ_TIMEOUT_MS = 500 ms
    expect(feed.items).toHaveLength(1);
  });
  it.each([[38_000, 39, 'CAUTION', 'warn'], [40_000, 40, 'DANGER', 'critical']] as const)('boundary at LP_DANGER_PCT: %i removed = %i%% is %s on the card and in the record', async (usd, pct, level, severity) => {
    const w = world(table({ events: ev(usd, 600) }));
    expect((await w.feed()).items[0]).toMatchObject({ level, note: { params: { pct } } });
    const { body } = await w.fast();
    expect(r07(body)).toMatchObject([{ severity, title: { params: { pct } } }]);
  });
  it('only the shown pool of a mint is recorded: the weaker pool of the same mint does not overwrite the card', async () => {
    const two = poolsDoc([pool(MINT, { dex: 'pumpswap', address: POOL, reserve: '60000' }), pool(MINT, { dex: 'pumpswap', address: OTHER_POOL, reserve: '60000' })], [tokenInc(MINT, 'GIGA')]);
    const w = world([[new RegExp(`/pools/${OTHER_POOL}/`), ev(15_000, 600)], ...table({ mega: two })]); // 20% there, 50% on the first pool
    expect((await w.feed()).items).toHaveLength(1);
    expect(w.sets.filter(([k]) => k.includes('note:lp:'))).toHaveLength(1);
    expect(r07((await w.fast()).body)).toMatchObject([{ severity: 'critical', title: { params: { pct: 50 } } }]);
  });
  it('`at` is the age of the documents, not the feed build: a cached events document older than the build sets dataAsOf', async () => {
    const w = world(table());
    await w.feed(); // events fetched at NOW and cached (15 min)
    w.advance(10 * min);
    await w.feed(); // megafilter refetched (5 min TTL), events served from the cache: fetched at NOW
    expect((await w.fast()).body.verdict.dataAsOf).toBe(iso(NOW)); // the build at NOW + 10 min would read 10 minutes fresher
  });
});

describe('fast X-ray reads the feed record', () => {
  it('feed built 10 minutes ago, event 55 minutes old then: DANGER with R07 and the feed percentage (the window re-cut would miss it)', async () => {
    const w = world(table({ events: ev(60_000, 55 * 60) }));
    const items = (await w.feed()).items;
    expect(items.map((i) => [i.level, i.note?.params])).toEqual([['DANGER', { pct: 50 }]]);
    w.advance(10 * min);
    const { status, body } = await w.fast();
    expect(status).toBe(200);
    expect(body.verdict.level).toBe('DANGER');
    expect(r07(body)).toMatchObject([{ severity: 'critical', title: { key: 'fact.lp_removed', params: { pct: 50, usd: 60000 } } }]);
    expect(body.verdict.dataAsOf).toBe(iso(NOW)); // the record's `at`, older than the documents fetched now
  });

  it('incomplete feed (a pool lookup failed, its entry would live 60 s): the record still stands minutes later', async () => {
    const two = poolsDoc([pool(MINT, { dex: 'pumpswap', address: POOL, reserve: '60000' }), pool(MINT, { dex: 'pumpswap', address: OTHER_POOL, reserve: '60000' })], [tokenInc(MINT, 'GIGA')]);
    const w = world([[new RegExp(`/pools/${OTHER_POOL}/`), 500], ...table({ mega: two })]);
    const feed = await w.feed();
    expect(feed.complete).toBe(false);
    w.advance(5 * min);
    const { body } = await w.fast();
    expect(body.verdict.level).toBe('DANGER');
    expect(r07(body)).toHaveLength(1);
  });

  it('the flagged pool is not the first included pool of the market document (another DEX first): still DANGER', async () => {
    const market = marketDoc();
    market.included.unshift({ type: 'pool', attributes: { address: OTHER_POOL, reserve_in_usd: '900000', pool_created_at: iso(NOW - 864e5) }, relationships: { dex: { data: { id: 'raydium' } } } } as never);
    const w = world(table({ market }));
    await w.feed();
    expect((await w.fast()).body.verdict.level).toBe('DANGER');
  });

  it("the market document's reserve differs from the feed's (47000 against 43000): the feed's DANGER stands, with its 41%", async () => {
    const w = world(table({ reserve: '43000', events: ev(30_000, 600), market: marketDoc({}, { reserve_in_usd: '47000' }) }));
    expect((await w.feed()).items[0]).toMatchObject({ level: 'DANGER', note: { params: { pct: 41 } } });
    const { body } = await w.fast();
    expect(body.verdict.level).toBe('DANGER');
    expect(r07(body)[0]).toMatchObject({ severity: 'critical', title: { params: { pct: 41 } } });
  });

  it('`ago` is the time since the last removal at the request clock (a known Date)', async () => {
    const w = world(table({ events: ev(60_000, 55 * 60) }));
    await w.feed();
    w.advance(10 * min);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(w.now());
    expect(r07((await w.fast()).body)[0]!.title.params.ago).toBe(65 * 60);
  });

  it('CAUTION on the card gives a warn fact and CAUTION', async () => {
    const w = world(table({ events: ev(15_000, 600) }));
    expect((await w.feed()).items[0]).toMatchObject({ level: 'CAUTION', note: { params: { pct: 20 } } });
    const { body } = await w.fast();
    expect(r07(body)).toMatchObject([{ severity: 'warn', title: { params: { pct: 20 } } }]);
    expect(body.verdict.level).toBe('CAUTION');
  });

  it('a mint the feed never showed is unchanged and costs no extra call (two fast sources only)', async () => {
    const w = world(table());
    const { body } = await w.fast();
    expect(r07(body)).toEqual([]);
    expect(body.verdict.level).toBe('CLEAN');
    expect(w.urls).toHaveLength(3); // info, market, top_traders prefetch
    expect(topCalls(w.urls)).toHaveLength(1);
  });

  it('reading the record costs no CoinGecko call and no credit', async () => {
    const w = world(table());
    await w.feed();
    const before = w.urls.length;
    const spent = (w.cg as unknown as { o: { governor: CreditGovernor } }).o.governor.spent;
    await w.fast();
    expect(w.urls.length - before).toBe(3); // info, market and top_traders (prefetch), no record call
    expect((w.cg as unknown as { o: { governor: CreditGovernor } }).o.governor.spent - spent).toBe(3); // info, market and the top_traders prefetch
  });

  it('the record expires after LP_WINDOW_SEC, not before (and not with the feed entry: 15 min)', async () => {
    const w = world(table());
    await w.feed();
    w.advance(LP_WINDOW_SEC * 1000 - 1000);
    expect(r07((await w.fast()).body)).toHaveLength(1);
    w.advance(2000);
    expect(r07((await w.fast()).body)).toEqual([]);
  });

  it('deep is unchanged by the record: the same facts with and without it, one R07 at most', async () => {
    const run = async (feed: boolean) => {
      const w = world([...withOver([[/megafilter/, megafilter('60000')], [/liquidity_events/, ev(60_000, 600)]]), ...healthy()]);
      if (feed) await w.feed();
      return (await w.deep()).body.verdict.facts as Array<{ rule: string; key: string }>;
    };
    const [a, b] = [await run(false), await run(true)];
    expect(b.map((f) => f.rule)).toEqual(a.map((f) => f.rule));
    expect(b.filter((f) => f.rule === 'R07').length).toBe(1);
  });
});
