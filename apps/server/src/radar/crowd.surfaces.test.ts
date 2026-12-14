// R19 in the overlay (POST /v1/resolve/quick) and in Discover "Clean gainers" (scry-9t0.52): same verdict as the fast X-Ray, one batched radar read.
import { generateKeyPairSync } from 'node:crypto';
import { routes } from '@scry/shared';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import type { AuthDeps } from '../auth/index.js';
import { CgClient, CreditGovernor, type CgCache, type CgFetch } from '../cg/client.js';
import { tokenInfo } from '../cg/fixtures.js';
import { M1, M2, pool, poolsDoc, tokenInc } from '../discover/fixtures.js';
import { pgStore } from '../discover/store.js';
import { insiderSets, votes } from '../db/schema.js';
import { createTestDb } from '../testdb.js';
import { insiderRow, memRwa, res, splMint, memRedis } from '../xray/testkit.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const TOKEN = 'known-install-token';
const FLAGGED = M1, FINE = M2;
const voter = (i: number) => `V${String(i).padStart(2, '0')}${'1'.repeat(40)}`;
const info = { data: { attributes: { ...tokenInfo.data.attributes } } };
const market = { data: { attributes: { name: 'T', symbol: 'T', price_usd: '1' } }, included: [{ type: 'pool', attributes: { address: 'Cb5WLA8BdUNvXxML7cFzWvWnSFFC9pc6x3xyTZxmyRHH' }, relationships: { dex: { data: { id: 'other-dex' } } } }] };
const mega = poolsDoc([pool(FLAGGED), pool(FINE, { name: 'ABC / SOL', address: 'BPSNNGDxoCyzDn29YgroS3MV4dqku18a2gAkKciiWyNL' })], [tokenInc(FLAGGED, 'GIGA'), tokenInc(FINE, 'ABC')]);

describe.skipIf(!DB)('R19 in the overlay and in Clean gainers (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, raw: PostgresJsDatabase, app: FastifyInstance;
  let fail = false;
  const statements: string[] = [];
  const feed = new Map<string, { v: string; ttl: number }>();
  const dbProxy = () => new Proxy(raw, { get: (t, k, r) => (k === 'select' && fail ? () => { throw new Error('db down'); } : Reflect.get(t, k, r)) });
  const cast = (mint: string, n: number, danger: number, from = 0) =>
    raw.insert(votes).values(Array.from({ length: n }, (_, i) => ({ sgtMint: `K${from + i}${'2'.repeat(40)}`, mint, label: i < danger ? 'danger' : 'safe', wallet: voter(from + i) })));
  const quick = async (mints: string[]) => {
    const r = await app.inject({ method: 'POST', url: '/v1/resolve/quick', payload: { entities: mints.map((value) => ({ kind: 'address', value })) }, headers: { 'x-install-token': TOKEN } });
    return { status: r.statusCode, results: routes.resolveQuick.response.parse(r.json()).results };
  };
  const gainers = async () => {
    const r = await app.inject({ method: 'GET', url: '/v1/discover?filter=clean_gainers', headers: { 'x-install-token': TOKEN } });
    await new Promise((x) => setTimeout(x, 5));
    return { status: r.statusCode, items: routes.discover.response.parse(r.json()).items.map((i) => i.mint) };
  };
  const xrayFast = async (mint: string) => (await app.inject({ method: 'GET', url: `/v1/xray/token/${mint}`, headers: { 'x-install-token': TOKEN } })).json().verdict;
  const reads = () => ({ votes: statements.filter((s) => /from "votes"/.test(s)).length, sets: statements.filter((s) => /from "insider_sets"/.test(s)).length });

  beforeAll(async () => {
    tdb = await createTestDb(DB!, { max: 8 });
    raw = drizzle(tdb.pg, { logger: { logQuery: (q) => { statements.push(q); } } });
    const rpc = () => ({ getMultipleAccounts: (keys: string[]) => ({ send: async () => ({ value: keys.map(() => ({ owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: [Buffer.alloc(82).toString('base64'), 'base64'] })) }) }), getTransaction: () => ({ send: async () => null }) });
    const fetch: CgFetch = async (url) => (url.includes('megafilter') ? res(200, mega) : url.includes('/info') ? res(200, info) : res(200, market));
    const nocache: CgCache = { get: async () => null, set: async () => {} };
    const cg = new CgClient({ apiKey: 'k', cache: nocache, governor: new CreditGovernor(100_000), fetch, sleep: async () => {} });
    const feedCache: CgCache = { get: async (k) => feed.get(k)?.v ?? null, set: async (k, v, _m, ttl) => { feed.set(k, { v, ttl }); } };
    const auth = { installExists: async (t: string) => t === TOKEN, jwtKey: generateKeyPairSync('ed25519').privateKey, db: raw, redis: memRedis() as unknown as Redis, domain: 'd', uri: 'u', prefix: 't:', sgtMints: async () => [] } as unknown as AuthDeps;
    const db = dbProxy();
    app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth, cg, resolve: { rpc: rpc as never, db }, discover: { cache: feedCache, store: pgStore(db) }, xray: { mintAccount: splMint, rwa: memRwa([]) } });
  });
  afterAll(async () => { await app?.close(); await tdb.drop(); });
  beforeEach(async () => { fail = false; feed.clear(); statements.length = 0; await tdb.pg`delete from votes`; await tdb.pg`delete from insider_sets`; });

  it('a flagged token is not CLEAN in the overlay and its verdict equals the fast X-Ray verdict; one batched read for two candidates', async () => {
    await cast(FLAGGED, 10, 7);
    statements.length = 0;
    const q = await quick([FLAGGED, FINE]);
    expect(q.status).toBe(200);
    expect(q.results.map((r) => [r.mint, r.level])).toEqual([[FLAGGED, 'CAUTION'], [FINE, 'CLEAN']]);
    expect(reads()).toEqual({ votes: 1, sets: 1 }); // two candidates, one read of votes (and one of insider sets): not one per candidate
    const x = await xrayFast(FLAGGED);
    expect(x.level).toBe('CAUTION');
    expect(x.facts.find((f: { rule: string }) => f.rule === 'R19')).toMatchObject({ title: { params: { danger: 7, total: 10, pct: 70 } } });
    expect(q.results[0]!.level).toBe(x.level);
    expect((await xrayFast(FINE)).level).toBe(q.results[1]!.level);
  });

  it('Clean gainers leaves the flagged token out and keeps the unflagged one; one batched read', async () => {
    await cast(FLAGGED, 10, 7);
    statements.length = 0;
    const g = await gainers();
    expect(g).toEqual({ status: 200, items: [FINE] });
    expect(reads()).toEqual({ votes: 1, sets: 1 });
    expect([...feed.values()].map((e) => e.ttl)).toEqual([900_000]); // complete: the usual 15 minutes (a flag reaches a cached feed within them)
  });

  it('below the thresholds nothing changes: 9 votes, or 6 of 10 danger', async () => {
    await cast(FLAGGED, 9, 9);
    await cast(FINE, 10, 6);
    expect((await quick([FLAGGED, FINE])).results.map((r) => r.level)).toEqual(['CLEAN', 'CLEAN']);
    expect((await gainers()).items).toEqual([FLAGGED, FINE]);
  });

  it('votes of the creator and insiders do not count (the shared exclusion): 10 danger, 3 of them excluded = 7, no flag', async () => {
    await cast(FLAGGED, 10, 10);
    await raw.insert(insiderSets).values(insiderRow(FLAGGED, voter(0), [voter(1), voter(2)]));
    expect((await quick([FLAGGED])).results[0]!.level).toBe('CLEAN');
    expect((await xrayFast(FLAGGED)).level).toBe('CLEAN');
    expect((await gainers()).items).toContain(FLAGGED);
  });

  it('a failing radar read: the overlay answers 200 with no confident CLEAN, the feed is incomplete (short cache) and has no CLEAN', async () => {
    fail = true;
    const q = await quick([FLAGGED, FINE]);
    expect(q.status).toBe(200);
    expect(q.results.map((r) => [r.mint, r.level])).toEqual([[FLAGGED, null], [FINE, null]]);
    const g = await gainers();
    expect(g).toEqual({ status: 200, items: [] });
    expect([...feed.values()].map((e) => e.ttl)).toEqual([60_000]);
  });

  // ---- timing: the radar read runs beside the lookups and never decides how long the overlay waits ----
  describe('timing', () => {
    let delay: number | 'hang' = 0; // applied to every awaited statement of the radar read
    let cgMs = 0, cgFail = false;
    const cacheMap = new Map<string, string>();
    let tapp: FastifyInstance;
    const slow = <T extends object>(b: T): T => new Proxy(b, {
      get: (t, k) => {
        if (k === 'then') return (ok: (v: unknown) => void, no: (e: unknown) => void) => {
          const run = () => (t as unknown as PromiseLike<unknown>).then(ok, no);
          if (delay === 'hang') return undefined;
          return delay ? void setTimeout(run, delay) : run();
        };
        const v = Reflect.get(t, k);
        return typeof v === 'function' ? (...a: unknown[]) => { const r = v.apply(t, a); return r && typeof r === 'object' ? slow(r) : r; } : v;
      },
    });
    let hangProxy: PostgresJsDatabase;
    const mkProxy = () => new Proxy(raw, { get: (t, k, r) => (k === 'select' ? (...a: unknown[]) => slow((t as never as { select: (...x: unknown[]) => object }).select(...a)) : Reflect.get(t, k, r)) });
    const timed = async (mints: string[]) => { const t0 = Date.now(); const r = await quick2(mints); return { ...r, ms: Date.now() - t0 }; };
    const quick2 = async (mints: string[]) => {
      const r = await tapp.inject({ method: 'POST', url: '/v1/resolve/quick', payload: { entities: mints.map((value) => ({ kind: 'address', value })) }, headers: { 'x-install-token': TOKEN } });
      return { status: r.statusCode, levels: routes.resolveQuick.response.parse(r.json()).results.map((x) => x.level) };
    };
    const honeypot = { data: { attributes: { ...tokenInfo.data.attributes, is_honeypot: true } } };

    beforeAll(() => {
      hangProxy = mkProxy();
      const rpc = () => ({ getMultipleAccounts: (keys: string[]) => ({ send: async () => ({ value: keys.map(() => ({ owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: [Buffer.alloc(82).toString('base64'), 'base64'] })) }) }), getTransaction: () => ({ send: async () => null }) });
      const fetch: CgFetch = async (url) => {
        if (cgMs) await new Promise((r) => setTimeout(r, cgMs));
        if (cgFail) return res(500);
        return url.includes('/info') ? res(200, url.includes(FLAGGED) ? honeypot : info) : res(200, market);
      };
      const cache: CgCache = { get: async (k) => cacheMap.get(k) ?? null, set: async (k, v) => { cacheMap.set(k, v); } };
      const cg = new CgClient({ apiKey: 'k', cache, governor: new CreditGovernor(100_000), fetch, sleep: async () => {} });
      const auth = { installExists: async (t: string) => t === TOKEN, jwtKey: generateKeyPairSync('ed25519').privateKey } as unknown as AuthDeps;
      tapp = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth, cg, resolve: { rpc: rpc as never, db: hangProxy }, xray: { rwa: memRwa([]) } });
    });
    afterAll(async () => { await tapp?.close(); });
    beforeEach(() => { delay = 0; cgMs = 0; cgFail = false; cacheMap.clear(); });

    it('hanging radar read plus a cached DANGER chip: DANGER comes back at once (R19 cannot change it)', async () => {
      await quick2([FLAGGED]); // warms the cache
      delay = 'hang';
      const r = await timed([FLAGGED]);
      expect([r.status, r.levels, r.ms < 300]).toEqual([200, ['DANGER'], true]);
    });

    it('hanging radar read plus a would-be CLEAN chip: level null, status 200, inside the quick deadline', async () => {
      await quick2([FINE]);
      delay = 'hang';
      const r = await timed([FINE]);
      expect([r.status, r.levels]).toEqual([200, [null]]);
      expect(r.ms).toBeLessThan(760); // QUICK_DEADLINE_MS 700 + the answer itself
    });

    it('a radar read of 450 ms beside a lookup of 250 ms: colours arrive, in about the longer of the two, not the sum', async () => {
      await cast(FINE, 10, 7);
      delay = 225; cgMs = 250; // two statements of 225 ms each = a 450 ms read
      const r = await timed([FINE]);
      expect([r.status, r.levels]).toEqual([200, ['CAUTION']]);
      expect(r.ms).toBeGreaterThanOrEqual(420);
      expect(r.ms).toBeLessThan(650);
    });

    it('a miss returns null without waiting for the radar', async () => {
      delay = 'hang'; cgFail = true;
      const r = await timed([FINE]);
      expect([r.status, r.levels, r.ms < 300]).toEqual([200, [null], true]);
    });

    it('Discover: a slow radar read does not delay the start of the candidate fetches', async () => {
      const starts: number[] = [];
      const t0 = Date.now();
      const fetch: CgFetch = async (url) => { if (url.includes('/info')) starts.push(Date.now() - t0); return url.includes('megafilter') ? res(200, mega) : url.includes('/info') ? res(200, info) : res(200, market); };
      const cg = new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(100_000), fetch, sleep: async () => {} });
      const auth = { installExists: async (t: string) => t === TOKEN, jwtKey: generateKeyPairSync('ed25519').privateKey } as unknown as AuthDeps;
      const store = { radar: async () => [], radarVotes: () => new Promise<Map<string, { danger: number; clone: number; safe: number }>>((r) => setTimeout(() => r(new Map([[FLAGGED, { danger: 0, clone: 0, safe: 0 }], [FINE, { danger: 0, clone: 0, safe: 0 }]])), 400)) };
      const a = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth, cg, discover: { cache: { get: async () => null, set: async () => {} }, store } });
      const r = await a.inject({ method: 'GET', url: '/v1/discover?filter=clean_gainers', headers: { 'x-install-token': TOKEN } });
      await a.close();
      expect(r.statusCode).toBe(200);
      expect(starts.length).toBeGreaterThan(0);
      expect(Math.max(...starts)).toBeLessThan(300); // every candidate fetch started long before the 400 ms read finished
    });
  });
});
