import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import type { AuthDeps } from '../auth/index.js';
import { sha256 } from '../auth/delete-me.js';
import { CgClient, CreditGovernor, type CgCache } from '../cg/client.js';
import { CG_NEGATIVE_TTL_SEC } from '../cg/ttl.js';
import { DEEP_CAPS, RESOLVE_CAPS, RESOLVE_QUICK_CAPS, ROUTE_CAPS, XRAY_CAPS } from './limit.js';
import { MINT, OTHER, TOKEN, WALLET, fake, getJson, memRedis, withOver } from './testkit.js';

// scry-9t0.107: a per-install limit on the X-Ray routes and a short negative cache for mints CoinGecko answers 404 for.
const OTHER_TOKEN = 'other-install-token';
const ih = sha256(TOKEN).slice(0, 32);
const key = (k: string) => `t:rl:${k}:${ih}`;
const gone = [[/\/tokens\//, 404]] as never;
const URLS = [`/v1/xray/token/${MINT}`, `/v1/xray/token/${MINT}/deep`, '/v1/xray/ticker/GIGA', `/v1/xray/wallet/${WALLET}`, '/v1/xray/rwa/gold'];

function setup(table = withOver([]), redis: unknown = memRedis(), logs?: string[]) {
  const f = fake(table);
  const store = new Map<string, string>();
  const sets: Array<[string, number]> = [];
  const cache = { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: string, _m: string, ttl: number) => { store.set(k, v); sets.push([k, ttl]); return 'OK'; } } as unknown as CgCache;
  const cg = new CgClient({ apiKey: 'k', cache, governor: new CreditGovernor(100_000), fetch: f.fetch, sleep: async () => {} });
  const auth = { installExists: async (t: string) => t === TOKEN || t === OTHER_TOKEN, jwtKey: generateKeyPairSync('ed25519').privateKey, redis, prefix: 't:' } as unknown as AuthDeps;
  return { app: buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth, cg, xray: {} }, logs ? { logger: { level: 'info', stream: { write: (m: string) => { logs.push(m); } } } } : undefined), urls: f.urls, sets, redis: redis as ReturnType<typeof memRedis> };
}

describe('negative cache for unknown mints', () => {
  it('a repeated request for a mint CoinGecko answers 404 for costs no paid request; the answer is the same; other mints are not affected', async () => {
    const h = setup(gone);
    const a = await getJson(h.app, URLS[0]!);
    expect([a.status, a.body.error.code]).toEqual([404, 'token_not_found']);
    const paid = h.urls.length;
    expect(paid).toBe(2); // info and market, once each (a 404 is not retried)
    await vi_flush();
    const b = await getJson(h.app, URLS[0]!);
    expect(b).toEqual(a);
    expect(h.urls.length).toBe(paid);
    await getJson(h.app, `/v1/xray/token/${OTHER}`);
    expect(h.urls.length).toBe(paid + 2);
    expect(h.sets.filter(([k]) => k.endsWith('#404')).map(([, ttl]) => ttl)).toEqual([CG_NEGATIVE_TTL_SEC * 1000, CG_NEGATIVE_TTL_SEC * 1000, CG_NEGATIVE_TTL_SEC * 1000, CG_NEGATIVE_TTL_SEC * 1000]);
    expect(CG_NEGATIVE_TTL_SEC).toBeLessThanOrEqual(300); // short: a token that gets listed is picked up soon
  });
  it('the deep route shares it: a repeated unknown mint costs no paid request at all, whatever the source', async () => {
    const h = setup([[/./, 404]] as never); // CoinGecko knows nothing about this mint: every call is a 404
    const first = await getJson(h.app, URLS[1]!);
    await vi_flush();
    expect(first.status).toBe(404);
    const paid = h.urls.length;
    expect(paid).toBeGreaterThan(2); // info, market and the sources started before the 404 is known
    const again = await getJson(h.app, URLS[1]!);
    await vi_flush();
    expect(again).toEqual(first);
    expect(h.urls.length).toBe(paid); // ALL of them: no URL is filtered out of the count
  });
  it('a fresh positive cache entry wins over a #404 entry', async () => {
    const f = fake([]);
    const store = new Map<string, string>();
    const cache = { get: async (k: string) => store.get(k) ?? null, set: async () => 'OK' } as unknown as CgCache;
    const now = Date.parse('2026-12-12T12:00:00Z');
    store.set('cg:/x', JSON.stringify({ d: { ok: 1 }, t: new Date(now).toISOString() }));
    store.set('cg:/x#404', '1');
    const cg = new CgClient({ apiKey: 'k', cache, governor: new CreditGovernor(100_000), fetch: f.fetch, sleep: async () => {}, now: () => now });
    expect((await cg.get('/x', {}, { ttlSec: 300, negativeTtlSec: 60, priority: 1 })).data).toEqual({ ok: 1 });
    expect(f.urls).toEqual([]);
  });
  it('a 500 is not remembered', async () => {
    const h = setup([[/\/tokens\//, 500]] as never);
    await getJson(h.app, URLS[0]!);
    await vi_flush();
    expect(h.sets.some(([k]) => k.endsWith('#404'))).toBe(false);
  });
});

const vi_flush = () => new Promise((r) => setTimeout(r, 10)); // the cache write is not awaited by the client

describe('per-install limits', () => {
  const post = (h: ReturnType<typeof setup>, url: string) => h.app.inject({ method: 'POST', url, headers: { 'x-install-token': TOKEN, 'content-type': 'application/json' }, payload: '{}' });
  const cap = (h: ReturnType<typeof setup>, name: string, n: number) => h.redis.counts.set(key(name), n);
  it.each(URLS)('%s: over the minute cap is 429 rate_limited with Retry-After and no upstream call', async (url) => {
    const h = setup();
    cap(h, 'xray-min', XRAY_CAPS.perMinute); // the next one is the 121st
    const r = await h.app.inject({ method: 'GET', url, headers: { 'x-install-token': TOKEN } });
    expect(r.statusCode).toBe(429);
    expect(r.json().error.code).toBe('rate_limited');
    expect(r.headers['retry-after']).toBe('30');
    expect(h.urls).toEqual([]);
  });
  it('the cap itself passes; the hour cap answers 429; a refused request does not count in the later counter', async () => {
    const h = setup();
    cap(h, 'xray-min', XRAY_CAPS.perMinute - 1);
    expect((await getJson(h.app, URLS[0]!)).status).toBe(200);
    const g = setup();
    cap(g, 'xray', XRAY_CAPS.perHour);
    expect((await getJson(g.app, URLS[0]!)).status).toBe(429);
    expect(g.urls).toEqual([]);
    const m = setup();
    cap(m, 'xray-min', XRAY_CAPS.perMinute);
    await getJson(m.app, URLS[0]!);
    expect(m.redis.counts.get(key('xray'))).toBeUndefined();
  });
  it('a 404 answer is not a separate counter', async () => {
    const h = setup(gone);
    await getJson(h.app, URLS[0]!);
    await vi_flush();
    expect([...h.redis.counts.keys()].sort()).toEqual([key('xray'), key('xray-min')].sort());
  });
  it('the deep route has its own caps on top of the general ones, and neither eats the other', async () => {
    const h = setup();
    cap(h, 'xray-deep-min', DEEP_CAPS.perMinute);
    expect((await getJson(h.app, URLS[1]!)).status).toBe(429);
    expect(h.urls).toEqual([]);
    expect(h.redis.counts.get(key('xray-min'))).toBe(1); // the general counter ran first
    expect((await getJson(h.app, URLS[0]!)).status).toBe(200); // the fast route has no deep cap
    expect(h.redis.counts.get(key('xray-deep-min'))).toBe(DEEP_CAPS.perMinute + 1); // the refused request was counted, the fast one was not
    const g = setup();
    cap(g, 'xray', XRAY_CAPS.perHour);
    expect((await getJson(g.app, URLS[1]!)).status).toBe(429);
    expect(g.redis.counts.get(key('xray-deep-min'))).toBeUndefined(); // refused by the general cap: the deep counter is not touched
    const hr = setup();
    cap(hr, 'xray-deep', DEEP_CAPS.perHour);
    expect((await getJson(hr.app, URLS[1]!)).status).toBe(429);
  });
  it('resolve and resolve/quick have their own counters, separate from X-Ray and from each other', async () => {
    const h = setup();
    cap(h, 'resolve-min', RESOLVE_CAPS.perMinute);
    const r = await post(h, '/v1/resolve');
    expect([r.statusCode, r.headers['retry-after']]).toEqual([429, '30']);
    expect((await post(h, '/v1/resolve/quick')).statusCode).not.toBe(429);
    expect((await getJson(h.app, URLS[0]!)).status).toBe(200);
    cap(h, 'resolve-quick', RESOLVE_QUICK_CAPS.perHour);
    expect((await post(h, '/v1/resolve/quick')).statusCode).toBe(429);
    const k = setup();
    cap(k, 'resolve-quick-min', RESOLVE_QUICK_CAPS.perMinute);
    expect((await post(k, '/v1/resolve/quick')).statusCode).toBe(429);
    expect((await post(k, '/v1/resolve')).statusCode).not.toBe(429);
  });
  it('no install token: 401 from the guard, nothing counted', async () => {
    const h = setup();
    expect((await getJson(h.app, URLS[0]!, null)).status).toBe(401);
    expect(h.redis.counts.size).toBe(0);
  });
  it('fails OPEN: a failing Redis serves the request and logs one warning', async () => {
    const broken = { ...memRedis(), multi: () => { throw new Error('down'); } };
    const logs: string[] = [];
    const h = setup(withOver([]), broken, logs);
    expect((await getJson(h.app, URLS[0]!)).status).toBe(200);
    expect(logs.filter((l) => l.includes('request limiter: redis failed, serving'))).toHaveLength(1);
    expect((await getJson(h.app, URLS[1]!)).status).toBe(200); // the deep route too
  });
});

describe('per-install limits of the other install-token routes', () => {
  const ID = '00000000-0000-4000-8000-000000000001';
  const ROUTES = [
    ['discover', 'GET', '/v1/discover'],
    ['radar-token', 'GET', `/v1/radar/token/${MINT}`],
    ['rpc', 'POST', '/v1/rpc/mainnet'],
    ['siws-challenge', 'GET', '/v1/auth/siws/challenge?cluster=mainnet'],
    ['devices', 'POST', '/v1/devices'],
    ['ack', 'POST', `/v1/incidents/${ID}/ack`],
  ] as const;
  const caps: Record<string, { perMinute: number; perHour: number }> = {
    discover: ROUTE_CAPS.discover, 'radar-token': ROUTE_CAPS.radarToken, rpc: ROUTE_CAPS.rpc, 'siws-challenge': ROUTE_CAPS.siwsChallenge, devices: ROUTE_CAPS.devices, ack: ROUTE_CAPS.ack,
  };
  const call = (h: ReturnType<typeof setup>, method: 'GET' | 'POST', url: string, token: string | null = TOKEN) =>
    h.app.inject({ method, url, headers: { ...(token ? { 'x-install-token': token } : {}), 'content-type': 'application/json' }, ...(method === 'POST' ? { payload: '{}' } : {}) });
  const seed = (h: ReturnType<typeof setup>, name: string, n: number) => h.redis.counts.set(key(name), n);

  it.each(ROUTES)('%s: the request after the minute cap is 429 with Retry-After; the hour cap too', async (name, method, url) => {
    const h = setup();
    seed(h, `${name}-min`, caps[name]!.perMinute);
    const r = await call(h, method, url);
    expect([r.statusCode, r.json().error.code, r.headers['retry-after']]).toEqual([429, 'rate_limited', '30']);
    const g = setup();
    seed(g, name, caps[name]!.perHour);
    expect((await call(g, method, url)).statusCode).toBe(429);
  });
  it.each(ROUTES)('%s: the cap itself passes, another install is not affected, no token is not counted', async (name, method, url) => {
    const h = setup();
    seed(h, `${name}-min`, caps[name]!.perMinute - 1);
    expect((await call(h, method, url)).statusCode).not.toBe(429);
    expect(h.redis.counts.get(key(`${name}-min`))).toBe(caps[name]!.perMinute);
    expect((await call(h, method, url)).statusCode).toBe(429);
    expect((await call(h, method, url, OTHER_TOKEN)).statusCode).not.toBe(429); // another install has its own counter
    expect(h.redis.counts.get(key(`${name}-min`))).toBe(caps[name]!.perMinute + 1);
    const n = setup();
    expect((await call(n, method, url, null)).statusCode).toBe(401);
    expect(n.redis.counts.size).toBe(0);
  });
  it.each(ROUTES)('%s: a token that is present but unknown is refused with 401 and creates no counter', async (name, method, url) => {
    const h = setup();
    expect((await call(h, method, url, 'unknown-install-token')).statusCode).toBe(401);
    expect(h.redis.counts.size).toBe(0);
  });
  it('the numbers of the caps are the documented ones', () => {
    expect({ xray: XRAY_CAPS, ...ROUTE_CAPS }).toEqual({
      xray: { perMinute: 120, perHour: 1500 }, discover: { perMinute: 60, perHour: 600 }, radarToken: { perMinute: 120, perHour: 1500 },
      rpc: { perMinute: 300, perHour: 6000 }, siwsChallenge: { perMinute: 10, perHour: 60 }, devices: { perMinute: 30, perHour: 300 }, ack: { perMinute: 20, perHour: 200 },
    });
  });
  it('each route counts under its own name', async () => {
    const h = setup();
    seed(h, 'devices-min', ROUTE_CAPS.devices.perMinute);
    expect((await call(h, 'POST', '/v1/devices')).statusCode).toBe(429);
    expect((await call(h, 'POST', `/v1/incidents/${ID}/ack`)).statusCode).not.toBe(429);
    expect((await call(h, 'GET', '/v1/discover')).statusCode).not.toBe(429);
  });
  it.each(ROUTES)('%s: a failing Redis serves the request and logs one warning', async (name, method, url) => {
    const broken = { ...memRedis(), multi: () => { throw new Error('down'); } };
    const logs: string[] = [];
    const h = setup(withOver([]), broken, logs);
    expect((await call(h, method, url)).statusCode).not.toBe(429);
    expect(logs.filter((l) => l.includes('request limiter: redis failed, serving'))).toHaveLength(1);
  });
});
