import { randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CG_TIMEOUT_MS, CgClient, CgError, CreditGovernor, DAY_MS, type CgCache, type CgFetch } from './client.js';
import { MINT, tokenInfo, tokenPrice } from './fixtures.js';
import { CG_CACHE_KEEP_SEC } from './ttl.js';

const KEY = 'fake-key-do-not-leak';
const INFO = `/onchain/networks/solana/tokens/${MINT}/info`;

function memCache(now: () => number): CgCache & { size(): number } {
  const m = new Map<string, { v: string; exp: number }>();
  return {
    async get(k) {
      const e = m.get(k);
      return e && e.exp > now() ? e.v : null;
    },
    async set(k, v, _mode, ttl) {
      m.set(k, { v, exp: now() + ttl });
    },
    size: () => m.size,
  };
}

const cancel = vi.fn(async () => {});
const res = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => ({
  status,
  body: { cancel },
  headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
  json: async () => body,
});

function setup(responses: Array<ReturnType<typeof res> | Error>, budget = 15000, t = { v: 0 }) {
  const now = () => t.v;
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  let i = 0;
  const fetch: CgFetch = async (url, init) => {
    calls.push({ url, headers: init.headers });
    const r = responses[Math.min(i++, responses.length - 1)]!;
    if (r instanceof Error) throw r;
    return r;
  };
  const sleeps: number[] = [];
  const governor = new CreditGovernor(budget, now);
  const cache = memCache(now);
  const client = new CgClient({
    apiKey: KEY, cache, governor, fetch,
    sleep: async (ms) => { sleeps.push(ms); },
    random: () => 0.5,
    now,
  });
  return { client, calls, sleeps, governor, cache, t };
}

describe('cache', () => {
  it('miss then hit, one upstream call, key sent as header only', async () => {
    const s = setup([res(200, tokenInfo)]);
    const a = await s.client.get(INFO, {}, { ttlSec: 300, priority: 1 });
    const b = await s.client.get(INFO, {}, { ttlSec: 300, priority: 1 });
    expect(a.data).toEqual(tokenInfo);
    expect(b.data).toEqual(tokenInfo);
    expect(b.fetchedAt).toBe(a.fetchedAt); // a cache hit keeps the real fetch time
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]!.headers['x-cg-pro-api-key']).toBe(KEY);
    expect(s.calls[0]!.url).toBe(`https://pro-api.coingecko.com/api/v3${INFO}`);
    expect(s.governor.spent).toBe(1);
  });
  it('peek reads the cache only: no fetch, no credit, what get cached, nothing when absent or expired', async () => {
    const s = setup([res(200, tokenInfo)]);
    expect(await s.client.peek(INFO, {}, 10)).toBeUndefined();
    const a = await s.client.get(INFO, {}, { ttlSec: 10, priority: 1 });
    expect(await s.client.peek(INFO, {}, 10)).toEqual(a);
    expect(s.calls).toHaveLength(1);
    expect(s.governor.spent).toBe(1);
    s.t.v += 10_001;
    expect(await s.client.peek(INFO, {}, 10)).toBeUndefined();
    expect(s.calls).toHaveLength(1);
  });
  it('expires after the TTL', async () => {
    const s = setup([res(200, tokenPrice)]);
    const q = { include_24hr_price_change: true };
    await s.client.get('/p', q, { ttlSec: 10, priority: 1 });
    s.t.v += 9_999;
    await s.client.get('/p', q, { ttlSec: 10, priority: 1 });
    expect(s.calls).toHaveLength(1);
    s.t.v += 2;
    await s.client.get('/p', q, { ttlSec: 10, priority: 1 });
    expect(s.calls).toHaveLength(2);
  });
  it('query order does not change the cache key; different queries do', async () => {
    const s = setup([res(200, {})]);
    await s.client.get('/x', { a: 1, b: 2 }, { ttlSec: 60, priority: 1 });
    await s.client.get('/x', { b: 2, a: 1 }, { ttlSec: 60, priority: 1 });
    expect(s.calls).toHaveLength(1);
    await s.client.get('/x', { a: 1, b: 3 }, { ttlSec: 60, priority: 1 });
    expect(s.calls).toHaveLength(2);
  });
  it('ttl 0 bypasses the cache; failures are not cached; key is not in cache keys', async () => {
    const s = setup([res(404), res(200, {}), res(200, {})]);
    await expect(s.client.get('/n', {}, { ttlSec: 60, priority: 1 })).rejects.toBeInstanceOf(CgError);
    expect(s.cache.size()).toBe(0);
    await s.client.get('/n', {}, { ttlSec: 0, priority: 1 });
    await s.client.get('/n', {}, { ttlSec: 0, priority: 1 });
    expect(s.calls).toHaveLength(3);
    await s.client.get('/n2', {}, { ttlSec: 60, priority: 1 });
    const seen: string[] = [];
    const spy: CgCache = { get: async () => null, set: async (k) => { seen.push(k); } };
    const c = new CgClient({ apiKey: KEY, cache: spy, governor: new CreditGovernor(100), fetch: async () => res(200, {}) });
    await c.get('/k', {}, { ttlSec: 5, priority: 1 });
    expect(seen.join()).not.toContain(KEY);
  });
});

describe('single-flight', () => {
  it('N concurrent identical calls make 1 upstream call and 1 credit', async () => {
    const s = setup([res(200, tokenInfo)]);
    const out = await Promise.all(Array.from({ length: 20 }, () => s.client.get(INFO, {}, { ttlSec: 0, priority: 2 })));
    expect(out.every((o) => o === out[0])).toBe(true);
    expect(s.calls).toHaveLength(1);
    expect(s.governor.byPriority[2]).toBe(1);
    await s.client.get(INFO, {}, { ttlSec: 0, priority: 2 }); // flight is released afterwards
    expect(s.calls).toHaveLength(2);
  });
  it('a failing flight rejects all waiters and then clears', async () => {
    const s = setup([res(400), res(200, {})]);
    const r = await Promise.allSettled([1, 2, 3].map(() => s.client.get('/f', {}, { ttlSec: 0, priority: 1 })));
    expect(r.every((x) => x.status === 'rejected')).toBe(true);
    expect(s.calls).toHaveLength(1);
    await expect(s.client.get('/f', {}, { ttlSec: 0, priority: 1 })).resolves.toMatchObject({ data: {} });
  });
});

describe('retries and timeout', () => {
  it('retries 429 and 5xx with growing jittered backoff, then succeeds', async () => {
    const s = setup([res(429), res(503), res(200, tokenInfo)]);
    await expect(s.client.get(INFO, {}, { ttlSec: 0, priority: 1 })).resolves.toMatchObject({ data: tokenInfo });
    expect(s.calls).toHaveLength(3);
    expect(s.sleeps).toEqual([375, 750]); // 250*1.5, 500*1.5
    expect(cancel).toHaveBeenCalledTimes(2); // bodies of the 429 and the 503 are released
    expect(s.governor.spent).toBe(3);
  });
  it('gives up after 3 retries (4 attempts) and does not leak the key', async () => {
    const s = setup([res(500)]);
    const e = (await s.client.get(INFO, {}, { ttlSec: 0, priority: 1 }).catch((x: CgError) => x)) as CgError;
    expect(e).toMatchObject({ code: 'http', status: 500 });
    expect(s.calls).toHaveLength(4);
    expect(String(e.message) + String(e.stack)).not.toContain(KEY);
  });
  it('does not retry other 4xx', async () => {
    const s = setup([res(400)]);
    await expect(s.client.get('/b', {}, { ttlSec: 0, priority: 1 })).rejects.toMatchObject({ status: 400 });
    expect(s.calls).toHaveLength(1);
  });
  it('honours Retry-After on 429', async () => {
    const s = setup([res(429, {}, { 'retry-after': '2' }), res(200, {})]);
    await s.client.get('/r', {}, { ttlSec: 0, priority: 1 });
    expect(s.sleeps).toEqual([2000]);
  });
  it('network errors are retried and their message is dropped', async () => {
    const s = setup([new Error(`ECONNRESET ${KEY}`), res(200, {})]);
    await expect(s.client.get('/r', {}, { ttlSec: 0, priority: 1 })).resolves.toMatchObject({ data: {} });
    const s2 = setup([new Error(`boom ${KEY}`)]);
    const e = (await s2.client.get('/r', {}, { ttlSec: 0, priority: 1 }).catch((x: CgError) => x)) as CgError;
    expect(e).toMatchObject({ code: 'network' });
    expect(e.message).not.toContain(KEY);
  });
  describe('timeout', () => {
    afterEach(() => vi.useRealTimers());
    it('aborts a hung request after 4 s and retries', async () => {
      vi.useFakeTimers();
      let n = 0;
      const fetch: CgFetch = (_u, init) => {
        n++;
        if (n === 3) return Promise.resolve(res(200, { ok: 1 }));
        return new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))));
      };
      const client = new CgClient({ apiKey: KEY, cache: memCache(() => 0), governor: new CreditGovernor(100), fetch, sleep: async () => {} });
      const p = client.get('/slow', {}, { ttlSec: 0, priority: 1 });
      await vi.advanceTimersByTimeAsync(CG_TIMEOUT_MS - 1);
      expect(n).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(CG_TIMEOUT_MS);
      await expect(p).resolves.toMatchObject({ data: { ok: 1 } });
      expect(n).toBe(3);
    });
    it('reports code timeout when every attempt hangs', async () => {
      vi.useFakeTimers();
      const fetch: CgFetch = (_u, init) => new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(new Error('x'))));
      const client = new CgClient({ apiKey: KEY, cache: memCache(() => 0), governor: new CreditGovernor(100), fetch, sleep: async () => {} });
      const p = client.get('/slow', {}, { ttlSec: 0, priority: 1 }).catch((e: CgError) => e);
      await vi.advanceTimersByTimeAsync(CG_TIMEOUT_MS * 4);
      expect(await p).toMatchObject({ code: 'timeout' });
    });
    it('a per-call timeoutMs alone still retries a timeout (the old rule); noTimeoutRetry stops after the first one', async () => {
      vi.useFakeTimers();
      let n = 0;
      const fetch: CgFetch = (_u, init) => { n++; return new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(new Error('x')))); };
      const client = new CgClient({ apiKey: KEY, cache: memCache(() => 0), governor: new CreditGovernor(100), fetch, sleep: async () => {} });
      const a = client.get('/slow', {}, { ttlSec: 0, priority: 1, timeoutMs: 20_000 }).catch((e: CgError) => e);
      await vi.advanceTimersByTimeAsync(20_000 * 4);
      expect(await a).toMatchObject({ code: 'timeout' });
      expect(n).toBe(4);
      n = 0;
      const b = client.get('/slow2', {}, { ttlSec: 0, priority: 1, timeoutMs: 20_000, noTimeoutRetry: true }).catch((e: CgError) => e);
      await vi.advanceTimersByTimeAsync(20_000 * 4);
      expect(await b).toMatchObject({ code: 'timeout' });
      expect(n).toBe(1);
    });
    it('noTimeoutRetry still retries a 5xx', async () => {
      const s = setup([res(500), res(200, { ok: 1 })]);
      await expect(s.client.get('/r', {}, { ttlSec: 0, priority: 1, noTimeoutRetry: true })).resolves.toMatchObject({ data: { ok: 1 } });
    });
  });
});

describe('credit governor P0-P3', () => {
  const B = 1000; // pace = 1000 * elapsed share; slack 5% = 50 credits
  it('counts credits per priority and resets on a new UTC day', async () => {
    const s = setup([res(200, {})], B);
    await s.client.get('/a', {}, { ttlSec: 0, priority: 0 });
    await s.client.get('/b', {}, { ttlSec: 0, priority: 3 });
    await s.client.get('/b2', {}, { ttlSec: 5, priority: 3 });
    await s.client.get('/b2', {}, { ttlSec: 5, priority: 3 }); // cache hit: free
    expect(s.governor.byPriority).toEqual({ 0: 1, 1: 0, 2: 0, 3: 2 });
    s.t.v += DAY_MS;
    expect(s.governor.spent).toBe(0);
  });
  it('ahead of pace: P3 off first, then P2 flagged for polling, P0/P1 still allowed', () => {
    const t = { v: DAY_MS / 2 }; // pace 500
    const g = new CreditGovernor(B, () => t.v);
    g.charge(1, 540);
    expect(g.level()).toBe('ok');
    expect(g.allows(3)).toBe(true);
    g.charge(1, 20); // 560 > 500 + 50
    expect(g.level()).toBe('p3_off');
    expect([g.allows(0), g.allows(1), g.allows(2), g.allows(3)]).toEqual([true, true, true, false]);
    expect(g.pollInsteadOfWs).toBe(false);
    g.charge(1, 50); // 610 > 500 + 100
    expect(g.level()).toBe('p2_poll');
    expect(g.pollInsteadOfWs).toBe(true);
    expect(g.allows(2)).toBe(true);
    t.v += DAY_MS / 4; // pace catches up
    expect(g.level()).toBe('ok');
  });
  it('exhausted budget: P3 refused, P0-P2 still allowed and counted, no hard stop', async () => {
    const s = setup([res(200, {})], 10);
    s.governor.charge(1, 10);
    expect(s.governor.level()).toBe('exhausted');
    expect(s.governor.pollInsteadOfWs).toBe(true);
    await expect(s.client.get('/d', {}, { ttlSec: 0, priority: 3 })).rejects.toMatchObject({ code: 'budget' });
    expect(s.calls).toHaveLength(0);
    for (const p of [0, 1, 2] as const) await expect(s.client.get(`/d${p}`, {}, { ttlSec: 0, priority: p })).resolves.toMatchObject({ data: {} });
    expect(s.governor.spent).toBe(13);
  });
  it('a refused P3 never takes a flight slot: a concurrent identical P0 call succeeds', async () => {
    const s = setup([res(200, { ok: 1 })], 10);
    s.governor.charge(1, 10);
    const [a, b] = await Promise.allSettled([
      s.client.get('/same', {}, { ttlSec: 0, priority: 3 }),
      s.client.get('/same', {}, { ttlSec: 0, priority: 0 }),
    ]);
    expect(a).toMatchObject({ status: 'rejected' });
    expect(b).toMatchObject({ status: 'fulfilled', value: { data: { ok: 1 } } });
  });
  it('a broken cache is a miss: throwing get and set, corrupt entry', async () => {
    const fetch = async () => res(200, { v: 1 });
    const mk = (cache: CgCache) => new CgClient({ apiKey: KEY, cache, governor: new CreditGovernor(100), fetch });
    const bad = (m: 'get' | 'set'): CgCache => ({
      get: async () => { if (m === 'get') throw new Error('redis down'); return null; },
      set: async () => { if (m === 'set') throw new Error('redis down'); },
    });
    await expect(mk(bad('get')).get('/q', {}, { ttlSec: 5, priority: 1 })).resolves.toMatchObject({ data: { v: 1 } });
    await expect(mk(bad('set')).get('/q', {}, { ttlSec: 5, priority: 1 })).resolves.toMatchObject({ data: { v: 1 } });
    const corrupt: CgCache = { get: async () => '{not json', set: async () => {} };
    await expect(mk(corrupt).get('/q', {}, { ttlSec: 5, priority: 1 })).resolves.toMatchObject({ data: { v: 1 } });
  });
  it('a hanging cache write does not delay the answer', async () => {
    const cache: CgCache = { get: async () => null, set: () => new Promise(() => {}) };
    const c = new CgClient({ apiKey: KEY, cache, governor: new CreditGovernor(100), fetch: async () => res(200, { v: 1 }) });
    await expect(c.get('/q', {}, { ttlSec: 5, priority: 1 })).resolves.toMatchObject({ data: { v: 1 } });
  });
  it('a failing cache write goes to the log callback', async () => {
    const log = vi.fn();
    const cache: CgCache = { get: async () => null, set: async () => { throw new Error('redis down'); } };
    const c = new CgClient({ apiKey: KEY, cache, governor: new CreditGovernor(100), fetch: async () => res(200, { v: 1 }), log });
    await c.get('/q', {}, { ttlSec: 5, priority: 1 });
    await new Promise((r) => setImmediate(r));
    expect(log).toHaveBeenCalledWith('cg cache write failed', expect.any(Error));
  });
  it('a denied P3 can still be served from the cache', async () => {
    const s = setup([res(200, { v: 1 })], 100);
    await s.client.get('/c', {}, { ttlSec: 60, priority: 1 });
    s.governor.charge(1, 100);
    await expect(s.client.get('/c', {}, { ttlSec: 60, priority: 3 })).resolves.toMatchObject({ data: { v: 1 } });
  });
});

describe('missing key', () => {
  it('fails with a config error naming the variable and makes no upstream call', async () => {
    const calls: string[] = [];
    const c = new CgClient({ apiKey: undefined, cache: memCache(() => 0), governor: new CreditGovernor(1), fetch: async (u) => { calls.push(u); return res(200, {}); } });
    await expect(c.get('/x', {}, { ttlSec: 0, priority: 0 })).rejects.toMatchObject({ code: 'config', message: expect.stringContaining('COINGECKO_API_KEY') });
    expect(calls).toHaveLength(0);
  });
});

const url = process.env.SCRY_TEST_REDIS_URL;
describe.skipIf(!url)('redis cache (integration)', () => {
  it('stores JSON with a TTL under our prefix and serves hits', async () => {
    const redis = new Redis(url!);
    const prefix = `cgtest:${randomBytes(6).toString('hex')}:`;
    try {
      let n = 0;
      const client = new CgClient({
        apiKey: KEY, cache: redis, governor: new CreditGovernor(100), keyPrefix: prefix,
        fetch: async () => { n++; return res(200, tokenInfo); },
      });
      await client.get(INFO, {}, { ttlSec: 300, priority: 1 });
      expect((await client.get(INFO, {}, { ttlSec: 300, priority: 1 })).data).toEqual(tokenInfo);
      expect(n).toBe(1);
      const ttl = await redis.pttl(prefix + INFO);
      expect(ttl).toBeGreaterThan(CG_CACHE_KEEP_SEC * 1000 - 10_000); // a 300 s write is kept 900 s; the reader's ttlSec decides freshness
      expect(ttl).toBeLessThanOrEqual(CG_CACHE_KEEP_SEC * 1000);
    } finally {
      const keys = await redis.keys(`${prefix}*`);
      if (keys.length) await redis.del(...keys);
      redis.disconnect();
    }
  });
});
