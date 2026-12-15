import { generateKeyPairSync } from 'node:crypto';
import { ApiError, routes } from '@scry/shared';
import { getAddressDecoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import type { AuthDeps } from '../auth/index.js';
import { CgClient, CreditGovernor, type CgCache, type CgFetch } from '../cg/client.js';
import { tokenInfo } from '../cg/fixtures.js';
import { addr } from '../xray/testkit.js';
import { DISCOVER_PREFETCH_MAX } from '../xray/rules.config.js';
import { liqDoc, M1, M2, M3, multiDoc, pool, poolsDoc, POOL1, priceDoc, tokenInc } from './fixtures.js';
import type { DiscoverStore } from './store.js';
import fixture from '../../../../packages/shared/fixtures/discover.json' with { type: 'json' };

const TOKENS = ['install-token-a', 'install-token-b'];
const auth = { installExists: async (t: string) => TOKENS.includes(t), jwtKey: generateKeyPairSync('ed25519').privateKey } as unknown as AuthDeps;
const NOW = Date.parse('2026-12-12T10:00:00Z');
const ago = (s: number) => new Date(NOW - s * 1000).toISOString();
const res = (status: number, body: unknown = {}) => ({ status, headers: { get: () => null }, json: async () => body });
const settle = () => new Promise((r) => setTimeout(r, 5));

/** A cache that honours TTL against a controllable clock. */
const clock = { t: NOW };
const ttlCache = (): CgCache & { m: Map<string, { v: string; exp: number }> } => {
  const m = new Map<string, { v: string; exp: number }>();
  return {
    m,
    get: async (k) => { const e = m.get(k); return e && e.exp > clock.t ? e.v : null; },
    set: async (k, v, _mode, ttlMs) => { m.set(k, { v, exp: clock.t + ttlMs }); },
  };
};

type Reply = ReturnType<typeof res>;
type H = (url: string) => Reply | Promise<Reply> | Error;
interface Opts { store?: Partial<DiscoverStore>; cache?: CgCache; clientCache?: CgCache; key?: boolean; governor?: CreditGovernor; deadlineMs?: number }
function mk(handler: H, o: Opts = {}) {
  clock.t = NOW;
  const urls: string[] = [];
  const tops: string[] = []; // the ahead-of-time top_traders calls of the feed's first items: asserted per test
  const fetch: CgFetch = async (url) => { (url.includes('top_traders') ? tops : urls).push(url); const r = await handler(url); if (r instanceof Error) throw r; return r; };
  const governor = o.governor ?? new CreditGovernor(100_000);
  const cg = new CgClient({ apiKey: o.key === false ? undefined : 'k', cache: o.clientCache ?? { get: async () => null, set: async () => {} }, governor, fetch, sleep: async () => {}, now: () => clock.t });
  const store: DiscoverStore = { radar: async () => [], ...o.store };
  const cache = o.cache ?? ttlCache();
  const app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth, cg, discover: { cache, store, now: () => clock.t, deadlineMs: o.deadlineMs } });
  return { app, urls, tops, cache: cache as ReturnType<typeof ttlCache>, governor };
}
type App = ReturnType<typeof mk>['app'];
const get = (app: App, filter: string, token: string | null = TOKENS[0]!) =>
  app.inject({ method: 'GET', url: `/v1/discover?filter=${filter}`, headers: token ? { 'x-install-token': token } : {} });
const parse = async (app: App, filter: string) => {
  const r = await get(app, filter);
  expect(r.statusCode).toBe(200);
  return routes.discover.response.parse(r.json());
};
const errOf = (r: { statusCode: number; json(): unknown }) => [r.statusCode, ApiError.parse(r.json()).error.code];

const megaDoc = poolsDoc([pool(M1), pool(M2, { name: 'ABC / SOL', price: '1.5' })], [tokenInc(M1, 'GIGA'), tokenInc(M2, 'ABC')]);
const infoFor = (over: Record<string, unknown> = {}) => ({ data: { attributes: { ...tokenInfo.data.attributes, ...over } } });
const marketFor = () => ({ data: { attributes: { name: 'T', symbol: 'T', price_usd: '1' } }, included: [{ type: 'pool', attributes: { address: 'Cb5WLA8BdUNvXxML7cFzWvWnSFFC9pc6x3xyTZxmyRHH' }, relationships: { dex: { data: { id: 'other-dex' } } } }] });
/** An incomplete feed is cached, but only for INCOMPLETE_FEED_TTL_SEC. */
const expectShort = (c: ReturnType<typeof ttlCache>) => expect([...c.m.values()].map((e) => e.exp - NOW)).toEqual([60_000]);
const isInfo = (u: string) => u.includes('/info');

describe('GET /v1/discover', () => {
  it('fixture shape parses with the route schema (contract sanity)', () => {
    expect(routes.discover.response.parse(fixture).items[0]!.note).toEqual({ key: 'discover.lp_removed', params: { pct: 42 } });
  });

  it('top_traders is asked ahead of time for the first items of a feed only, at P3, once per mint', async () => {
    const mints = [0, 1, 2, 4, 5, 6, 7, 8].map(addr);
    const doc = poolsDoc(mints.map((m) => pool(m)), mints.map((m, i) => tokenInc(m, `T${i}`)));
    const { app, tops, governor } = mk(() => res(200, doc));
    const b = await parse(app, 'fresh');
    expect(b.items.length).toBeGreaterThan(DISCOVER_PREFETCH_MAX);
    expect(tops).toHaveLength(DISCOVER_PREFETCH_MAX);
    expect(tops.map((u) => mints.findIndex((m) => u.includes(m))).sort()).toEqual([0, 1, 2, 3, 4]); // the first five items, in feed order
    expect(governor.byPriority[3]).toBe(DISCOVER_PREFETCH_MAX + 1); // the feed's own megafilter call and the prefetches
    expect(governor.byPriority[1]).toBe(0);
  });

  it('rejects an unknown filter and a missing token', async () => {
    const { app } = mk(() => res(200, megaDoc));
    expect((await get(app, 'nope')).statusCode).toBe(400);
    expect((await get(app, 'fresh', null)).statusCode).toBe(401);
  });

  it('fresh: one megafilter call with the spec params, items parse', async () => {
    const { app, urls, tops } = mk(() => res(200, megaDoc));
    const b = await parse(app, 'fresh');
    expect(b.items.map((i) => [i.mint, i.symbol, i.priceUsd, i.change24hPct, i.level, i.note])).toEqual([
      [M1, 'GIGA', 0.00042, 12.5, null, null], [M2, 'ABC', 1.5, 12.5, null, null]]);
    expect(urls).toHaveLength(1);
    expect(tops).toHaveLength(2); // one top_traders prefetch per item
    expect(urls[0]).toContain('/onchain/pools/megafilter?');
    expect(urls[0]).toContain('pool_created_hour_max=24');
    expect(urls[0]).toContain('sort=h1_trending');
    expect(urls[0]).toContain('dexes=pumpswap%2Cmeteora-damm-v2');
  });

  describe('clean_gainers', () => {
    const verdicts = (u: string) => {
      if (u.includes('megafilter')) return res(200, megaDoc);
      if (isInfo(u)) return res(200, infoFor(u.includes(M2) ? { is_honeypot: true } : {}));
      return res(200, marketFor());
    };

    it('keeps only CLEAN verdicts: 1 + 2 calls per candidate, all at priority P3', async () => {
      const { app, urls, tops, governor } = mk(verdicts);
      const b = await parse(app, 'clean_gainers');
      expect(b.items.map((i) => [i.mint, i.level])).toEqual([[M1, 'CLEAN']]);
      expect(urls).toHaveLength(5);
      expect(tops).toHaveLength(1);
      expect(urls[0]).toContain('sort=h24_price_change_percentage_desc');
      expect(urls[0]).toContain('reserve_in_usd_min=50000');
      expect(governor.byPriority[3]).toBe(6); // 5 verdict calls + the top_traders prefetch of the one CLEAN item
      expect(governor.byPriority[1]).toBe(0);
    });

    it('a 24 h change above the cap is left out before any verdict call; one at the cap stays', async () => {
      const doc = poolsDoc([pool(M1, { h24: '1000' }), pool(M2, { h24: '1000.01', address: M3 })], [tokenInc(M1, 'GIGA'), tokenInc(M2, 'ABC')]);
      const { app, urls } = mk((u) => (u.includes('megafilter') ? res(200, doc) : isInfo(u) ? res(200, infoFor()) : res(200, marketFor())));
      expect((await parse(app, 'clean_gainers')).items.map((i) => i.mint)).toEqual([M1]);
      expect(urls.some((u) => u.includes(M2))).toBe(false);
    });

    it('verdict calls are refused like any P3 call when the governor says so', async () => {
      const governor = new CreditGovernor(100, () => NOW + 3_600_000); // an hour into the day
      governor.charge(3, 60); // far ahead of the linear pace: P3 off
      const { app, urls } = mk(verdicts, { governor });
      expect(errOf(await get(app, 'clean_gainers'))).toEqual([503, 'upstream_unavailable']);
      expect(urls).toHaveLength(0);
    });

    it('a failed source leaves the token out; the answer is incomplete and cached only briefly', async () => {
      const { app, cache } = mk((u) => (u.includes('megafilter') ? res(200, megaDoc) : u.includes(M2) ? res(404) : isInfo(u) ? res(200, infoFor()) : res(200, marketFor())));
      expect((await parse(app, 'clean_gainers')).items.map((i) => i.mint)).toEqual([M1]);
      await settle();
      expectShort(cache);
    });

    it('a source that answers after the budget counts as failed (late)', async () => {
      const { app, cache } = mk(async (u) => {
        if (u.includes('megafilter')) return res(200, megaDoc);
        if (u.includes(M2)) await new Promise((r) => setTimeout(r, 2200)); // over the 2000 ms budget
        return isInfo(u) ? res(200, infoFor()) : res(200, marketFor());
      });
      expect((await parse(app, 'clean_gainers')).items.map((i) => i.mint)).toEqual([M1]);
      await settle();
      expectShort(cache);
    }, 10_000);

    it('after a failed candidate the degraded feed is served for 60 s without new upstream calls, then rebuilt', async () => {
      const { app, urls } = mk((u) => (u.includes('megafilter') ? res(200, megaDoc) : u.includes(M2) ? res(404) : isInfo(u) ? res(200, infoFor()) : res(200, marketFor())));
      await parse(app, 'clean_gainers');
      await settle();
      const n = urls.length;
      clock.t += 30_000;
      await parse(app, 'clean_gainers');
      expect(urls.length).toBe(n);
      clock.t += 31_000;
      await parse(app, 'clean_gainers');
      expect(urls.length).toBeGreaterThan(n);
    });

    it('a partial verdict (market failed) is never clean', async () => {
      const { app } = mk((u) => (u.includes('megafilter') ? res(200, megaDoc) : isInfo(u) ? res(200, infoFor()) : res(404)));
      expect((await parse(app, 'clean_gainers')).items).toEqual([]);
    });

    it.each([
      ['info body null', (u: string) => (isInfo(u) ? res(200, null) : res(200, marketFor()))],
      ['market included is a number', (u: string) => (isInfo(u) ? res(200, infoFor()) : res(200, { data: { attributes: {} }, included: 3 }))],
      ['info without data', (u: string) => (isInfo(u) ? res(200, {}) : res(200, marketFor()))],
      ['info data without attributes', (u: string) => (isInfo(u) ? res(200, { data: {} }) : res(200, marketFor()))],
      ['info attributes is an array', (u: string) => (isInfo(u) ? res(200, { data: { attributes: [] } }) : res(200, marketFor()))],
      ['market body null', (u: string) => (isInfo(u) ? res(200, infoFor()) : res(200, null))],
    ])('malformed verdict document (%s): candidate left out, feed still answers 200', async (_n, h) => {
      const { app, cache } = mk((u) => (u.includes('megafilter') ? res(200, megaDoc) : h(u)));
      expect((await parse(app, 'clean_gainers')).items).toEqual([]);
      await settle();
      expectShort(cache);
    });

    it('verdicts are recomputed on every feed refresh (no level cache)', async () => {
      const cache = ttlCache();
      const { app, urls, tops } = mk(verdicts, { cache });
      await parse(app, 'clean_gainers');
      cache.m.clear();
      const before = urls.length, topsBefore = tops.length;
      await parse(app, 'clean_gainers');
      expect(urls.length - before).toBe(5); // no client cache in this harness: every refresh refetches
      expect(tops.length - topsBefore).toBe(1); // the one CLEAN item
    });
  });

  describe('lp_dumps', () => {
    const mega = poolsDoc(
      [pool(M1, { address: M3, reserve: '58000' }), pool(M2, { address: M2, reserve: '90000' }), pool(M1, { address: POOL1, reserve: '58000' })],
      [tokenInc(M1, 'GIGA'), tokenInc(M2, 'ABC')]);

    it('one megafilter call, then events per pool (every pool checked, one row per mint); DANGER at 40%+, old events ignored, note carries pct', async () => {
      const { app, urls, tops } = mk((u) => {
        if (u.includes('megafilter')) return res(200, mega);
        if (u.includes(`/pools/${M3}/`)) return res(200, liqDoc([{ usd: '42000', ts: ago(600) }]));
        if (u.includes(`/pools/${POOL1}/`)) return res(200, liqDoc([{ usd: '20000', ts: ago(600) }])); // second pool of GIGA: 26%
        return res(200, liqDoc([{ usd: '1000', ts: ago(600) }, { usd: '99999', ts: ago(7200) }]));
      });
      const b = await parse(app, 'lp_dumps');
      expect(b.items.map((i) => [i.mint, i.level, i.note?.params])).toEqual([[M1, 'DANGER', { pct: 42 }]]);
      expect(b.items[0]!.note?.key).toBe('discover.lp_removed');
      expect(urls).toHaveLength(4);
      expect(tops).toHaveLength(1);
      expect(urls[0]).toContain('/onchain/pools/megafilter?');
      expect(urls[0]).toContain('dexes=pumpswap%2Cmeteora-damm-v2');
      expect(urls[0]).toContain('sort=h1_trending');
    });

    it('emits one row per mint: the pool with the highest percentage', async () => {
      const { app } = mk((u) => (u.includes('megafilter') ? res(200, mega) : u.includes(`/pools/${POOL1}/`) ? res(200, liqDoc([{ usd: '20000', ts: ago(60) }])) : res(200, liqDoc([{ usd: '42000', ts: ago(60) }]))));
      const b = await parse(app, 'lp_dumps');
      expect(b.items.map((i) => [i.mint, i.note?.params])).toEqual([[M1, { pct: 42 }], [M2, { pct: 32 }]]);
    });

    it('a missing or non-positive reserve is skipped, not shown as 100%; negative or non-numeric volumes are ignored', async () => {
      const noReserve = { ...pool(M1, { address: M3 }), attributes: { ...pool(M1).attributes, address: M3, reserve_in_usd: null } };
      const doc = poolsDoc([noReserve, pool(M2, { address: M2, reserve: '0' }), pool(M1, { address: POOL1, reserve: '1000' })], [tokenInc(M1, 'GIGA'), tokenInc(M2, 'ABC')]);
      const { app } = mk((u) => (u.includes('megafilter') ? res(200, doc) : res(200, liqDoc([{ usd: '5000', ts: ago(60) }, { usd: '-99999', ts: ago(60) }, { usd: 'abc', ts: ago(60) }]))));
      const b = await parse(app, 'lp_dumps');
      expect(b.items.map((i) => i.note?.params)).toEqual([{ pct: 83 }]); // 5000 / (1000 + 5000), only the third pool
    });

    it('a failed pool lookup keeps the rest but the answer is cached only briefly', async () => {
      const { app, cache } = mk((u) => (u.includes('megafilter') ? res(200, mega) : u.includes(`/pools/${M2}/`) ? res(400) : res(200, liqDoc([{ usd: '42000', ts: ago(60) }]))));
      expect((await parse(app, 'lp_dumps')).items.map((i) => i.mint)).toEqual([M1]);
      await settle();
      expectShort(cache);
    });

    it('the feed entry and the per-pool events both live 15 minutes', async () => {
      const clientCache = ttlCache();
      const { app, urls } = mk((u) => (u.includes('megafilter') ? res(200, mega) : res(200, liqDoc([{ usd: '42000', ts: ago(60) }]))), { clientCache });
      await parse(app, 'lp_dumps');
      await settle();
      const events = (l: string[]) => l.filter((u) => u.includes('liquidity_events')).length;
      expect(events(urls)).toBe(3);
      clock.t += 301_000; // the 15 minute feed entry is still valid: nothing is fetched
      await parse(app, 'lp_dumps');
      expect(events(urls)).toBe(3);
      clock.t += 700_000; // past 15 minutes in total: feed and events both expired
      await parse(app, 'lp_dumps');
      expect(events(urls)).toBe(6);
    });
  });

  // Shaped like the live megafilter answer: memecoin base, tokenized stock quote, tokens and dex in `included`.
  const livePool = {
    id: `solana_${POOL1}`, type: 'pool',
    attributes: { address: POOL1, name: 'MEME / NVDAx', base_token_price_usd: '0.0172', quote_token_price_usd: '129.35', price_change_percentage: { h24: '17.8' }, reserve_in_usd: '486779.52' },
    relationships: { base_token: { data: { id: `solana_${M2}`, type: 'token' } }, quote_token: { data: { id: `solana_${M1}`, type: 'token' } }, dex: { data: { id: 'raydium', type: 'dex' } } },
  };
  const liveDoc = { data: [livePool], included: [tokenInc(M1, 'NVDAx'), tokenInc(M2, 'MEME'), { id: 'raydium', type: 'dex', attributes: { name: 'Raydium' } }] };

  it('stocks: one megafilter call with the rwa_stock preset and include, by 24 h volume; the stock is the QUOTE token of the pool', async () => {
    const { app, urls, tops } = mk(() => res(200, liveDoc));
    const b = await parse(app, 'stocks');
    expect(b.items.map((i) => [i.mint, i.symbol, i.name, i.logoUrl, i.priceUsd, i.change24hPct, i.level, i.note])).toEqual([[M1, 'NVDAx', 'NVDAx coin', 'https://img.example/NVDAx.png', 129.35, null, null, null]]);
    expect(urls).toHaveLength(1);
    expect(tops).toHaveLength(1);
    expect(urls[0]).toContain('quote_token_preset=rwa_stock');
    expect(urls[0]).toContain('sort=h24_volume_usd_desc');
    expect(decodeURIComponent(urls[0]!)).toContain('include=base_token,quote_token,dex');
  });

  it('stocks: a stock listed in several pools shows once; the quote symbol falls back to the pool name', async () => {
    const second = { ...livePool, relationships: { ...livePool.relationships, base_token: { data: { id: `solana_${M3}`, type: 'token' } } } };
    const { app } = mk(() => res(200, { data: [livePool, second], included: [{ ...tokenInc(M1, 'X'), attributes: { address: M1 } }] }));
    const b = await parse(app, 'stocks');
    expect(b.items.map((i) => [i.mint, i.symbol])).toEqual([[M1, 'NVDAx']]);
  });

  it('stocks: of several pools of one stock the one with the largest reserve wins, not the one listed first (busiest)', async () => {
    const big = { ...livePool, id: 'solana_pool-big', attributes: { ...livePool.attributes, quote_token_price_usd: '130.00', reserve_in_usd: '900000' } };
    const { app } = mk(() => res(200, { ...liveDoc, data: [livePool, big] }));
    expect((await parse(app, 'stocks')).items.map((i) => [i.mint, i.priceUsd])).toEqual([[M1, 130]]);
  });

  it('stocks: API order A, B, A, C keeps the feed order; A takes its larger-reserve pool, C having the largest reserve does not move up', async () => {
    const mk3 = (id: string, quote: string, reserve: string, price: string) => ({ ...livePool, id: `solana_${id}`, attributes: { ...livePool.attributes, quote_token_price_usd: price, reserve_in_usd: reserve }, relationships: { ...livePool.relationships, quote_token: { data: { id: `solana_${quote}`, type: 'token' } } } });
    const inc = [tokenInc(M1, 'AAA'), tokenInc(M3, 'BBB'), tokenInc(M2, 'CCC'), tokenInc(POOL1, 'MEME')];
    const docs = { data: [mk3('p1', M1, '100', '1'), mk3('p2', M3, '200', '2'), mk3('p3', M1, '300', '3'), mk3('p4', M2, '9000', '4')], included: inc };
    const { app } = mk(() => res(200, docs));
    expect((await parse(app, 'stocks')).items.map((i) => [i.symbol, i.priceUsd])).toEqual([['AAA', 3], ['BBB', 2], ['CCC', 4]]);
  });

  it('names and symbols with HTML entities arrive as plain text, decoded once', async () => {
    const inc = { ...tokenInc(M2, 'S&amp;P'), attributes: { address: M2, name: 'S&amp;P500 &lt;x&gt; &#39;q&#39; &#x26; &quot;z&quot; &amp;amp;', symbol: 'S&amp;P', image_url: 'https://img.example/s.png' } };
    const { app } = mk(() => res(200, { data: [livePool], included: [tokenInc(M1, 'NVDAx'), inc] }));
    const b = await parse(app, 'fresh');
    expect([b.items[0]!.symbol, b.items[0]!.name]).toEqual(['S&P', `S&P500 <x> 'q' & "z" &amp;`]);
  });

  it('every pool megafilter feed sends include=base_token,quote_token,dex and reads the base token with its name and logo', async () => {
    for (const f of ['fresh', 'lp_dumps'] as const) {
      const { app, urls } = mk((u) => (u.includes('/megafilter') ? res(200, liveDoc) : res(200, liqDoc([]))));
      const b = await parse(app, f);
      expect(decodeURIComponent(urls[0]!)).toContain('include=base_token,quote_token,dex');
      if (f === 'fresh') expect(b.items.map((i) => [i.mint, i.symbol, i.name, i.logoUrl, i.priceUsd, i.change24hPct])).toEqual([[M2, 'MEME', 'MEME coin', 'https://img.example/MEME.png', 0.0172, 17.8]]);
    }
    const g = mk(() => res(200, liveDoc));
    await parse(g.app, 'clean_gainers');
    expect(decodeURIComponent(g.urls[0]!)).toContain('include=base_token,quote_token,dex');
  });

  it('radar: up to 50 mints go into one tokens/multi call', async () => {
    const mints = Array.from({ length: 55 }, (_, i) => getAddressDecoder().decode(new Uint8Array(32).fill(i + 1)));
    const { urls, app } = mk((u) => (u.includes('/multi/') ? res(200, multiDoc([])) : res(200, priceDoc({}))), { store: { radar: async () => mints.map((mint) => ({ mint, checks: 1, votes: 0 })) } });
    await get(app, 'radar');
    expect(urls.find((u) => u.includes('/multi/'))!.split('/multi/')[1]!.split('?')[0]!.split(',')).toHaveLength(50);
  });

  it('stocks: an empty answer is an empty list', async () => {
    expect((await parse(mk(() => res(200, poolsDoc([], []))).app, 'stocks')).items).toEqual([]);
  });

  describe('radar', () => {
    it('ranks what the store returns, exposes no counts or wallets; empty store = empty list and no call', async () => {
      const rows = [{ mint: M2, checks: 5, votes: 1 }, { mint: M1, checks: 2, votes: 0 }];
      const { app, urls, tops } = mk((u) => (u.includes('/multi/') ? res(200, multiDoc([[M1, 'A'], [M2, 'B']])) : res(200, priceDoc({ [M2]: '3.5' }))), { store: { radar: async () => rows } });
      const b = await parse(app, 'radar');
      expect(b.items.map((i) => [i.mint, i.change24hPct])).toEqual([[M2, 3.5], [M1, null]]);
      expect(Object.keys(b.items[0]!).sort()).toEqual(['change24hPct', 'level', 'logoUrl', 'mint', 'name', 'note', 'priceUsd', 'symbol']);
      expect(urls).toHaveLength(2);
      expect(tops).toHaveLength(2);
      const empty = mk(() => res(500));
      expect((await parse(empty.app, 'radar')).items).toEqual([]);
      expect(empty.urls).toHaveLength(0);
    });

    it('a database error is 503 unavailable, not a CoinGecko 502', async () => {
      const { app } = mk(() => res(200), { store: { radar: async () => { throw new Error('connection refused'); } } });
      expect(errOf(await get(app, 'radar'))).toEqual([503, 'unavailable']);
    });
  });

  it('logos: a relative missing.png becomes null; addresses that are not 32-byte keys are dropped from items and URLs', async () => {
    const bad = 'z'.repeat(44); // base58 alphabet, wrong length once decoded
    const doc = poolsDoc([pool(M1), pool(bad)], [{ ...tokenInc(M1, 'GIGA'), attributes: { address: M1, symbol: 'GIGA', image_url: 'missing.png' } }, tokenInc(bad, 'BAD')]);
    const fresh = await parse(mk(() => res(200, doc)).app, 'fresh');
    expect(fresh.items.map((i) => [i.mint, i.logoUrl])).toEqual([[M1, null]]);
    const lp = mk((u) => (u.includes('megafilter') ? res(200, poolsDoc([pool(M1, { address: bad })], [tokenInc(M1, 'G')])) : res(200, liqDoc([]))));
    expect((await parse(lp.app, 'lp_dumps')).items).toEqual([]);
    expect(lp.urls).toHaveLength(1); // the pool with a bad address never reached a URL
    const rd = mk((u) => (u.includes('/multi/') ? res(200, multiDoc([[M1, 'A']])) : res(200, priceDoc({}))), { store: { radar: async () => [{ mint: bad, checks: 1, votes: 0 }, { mint: M1, checks: 1, votes: 0 }] } });
    await parse(rd.app, 'radar');
    expect(rd.urls[0]).not.toContain(bad);
  });

  it('shared cache: two different installs, one upstream fetch; concurrent requests are single-flight', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { app, urls, tops } = mk(async () => { await gate; return res(200, megaDoc); });
    const reqs = [get(app, 'fresh', TOKENS[0]), get(app, 'fresh', TOKENS[1]), get(app, 'fresh', TOKENS[0])];
    release();
    const out = await Promise.all(reqs);
    expect(out.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    expect(urls).toHaveLength(1);
    expect(tops).toHaveLength(2); // one build, not three
    await settle();
    const again = await get(app, 'fresh', TOKENS[1]);
    expect(again.json()).toEqual(out[0]!.json());
    expect(urls).toHaveLength(1);
    expect(tops).toHaveLength(2);
    clock.t += 301_000; // the TTL-honouring cache expires the entry (fresh feed: 5 minutes): a new fetch happens
    expect((await get(app, 'fresh', TOKENS[1])).statusCode).toBe(200);
    expect(urls).toHaveLength(2);
    expect(tops).toHaveLength(4); // the rebuild asks again once the cached top_traders expired
  });

  it('a failed upstream answers 502 upstream_unavailable and is not cached: the next request fetches again', async () => {
    let fail = true;
    const { app, urls, tops } = mk(() => (fail ? res(500) : res(200, megaDoc)));
    expect(errOf(await get(app, 'fresh'))).toEqual([502, 'upstream_unavailable']);
    const after = urls.length;
    fail = false;
    expect((await get(app, 'fresh')).statusCode).toBe(200);
    expect(urls.length).toBe(after + 1);
    expect(tops).toHaveLength(2); // the failed build asked for nothing; the good one for both items
  });

  it('missing API key is 503 upstream_not_configured', async () => {
    expect(errOf(await get(mk(() => res(200), { key: false }).app, 'fresh'))).toEqual([503, 'upstream_not_configured']);
  });

  it('malformed upstream shapes give fewer or zero items, never a 500', async () => {
    for (const bad of [null, 42, 'x', [], {}, { data: 'x', included: 3 }, { data: [null, 1, { attributes: 'x' }, { attributes: {}, relationships: { base_token: { data: { id: 'solana_notanaddress' } } } }] }]) {
      const { app } = mk(() => res(200, bad));
      for (const f of ['fresh', 'clean_gainers', 'lp_dumps', 'stocks'] as const) expect((await parse(app, f)).items).toEqual([]);
    }
  });

  it('a broken, rejecting or never-answering cache is a miss; the request still answers', async () => {
    const broken = ttlCache();
    broken.m.set('discover:v1:fresh', { v: '{not json', exp: Infinity });
    const a = mk(() => res(200, megaDoc), { cache: broken });
    expect((await parse(a.app, 'fresh')).items).toHaveLength(2);
    expect(a.urls).toHaveLength(1);
    expect(a.tops).toHaveLength(2);
    const rejecting = mk(() => res(200, megaDoc), { cache: { get: async () => { throw new Error('redis down'); }, set: async () => { throw new Error('redis down'); } } });
    expect((await parse(rejecting.app, 'fresh')).items).toHaveLength(2);
    const hanging = mk(() => res(200, megaDoc), { cache: { get: () => new Promise(() => {}), set: () => new Promise(() => {}) } });
    expect((await parse(hanging.app, 'fresh')).items).toHaveLength(2);
  });
  it('a feed still building at the deadline answers 502; the build goes on, fills the cache and the retry is served from it', async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    const slow = mk(async () => { await gate; return res(200, megaDoc); }, { deadlineMs: 30 });
    expect(errOf(await get(slow.app, 'fresh'))).toEqual([502, 'upstream_unavailable']);
    open();
    await settle();
    expect(slow.cache.m.size).toBe(1);
    expect((await parse(slow.app, 'fresh')).items).toHaveLength(2);
    expect(slow.urls).toHaveLength(1); // one upstream call: the late answer came from the same build
  });
});
