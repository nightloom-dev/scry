import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { ApiError, routes } from '@scry/shared';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import { installErrorHandlers } from '../api/errors.js';
import { createAuth } from '../auth/index.js';
import { createTestDb } from '../testdb.js';
import { installs, sgtClaims, votes, xrayViews } from '../db/schema.js';
import fixture from '@scry/shared/fixtures/radarToken.json';
import { UNWEIGHTED_PREFIX, VOTES_PER_SGT_HOUR } from './config.js';
import { radarRoutes, radarSummary } from './radar.js';
import { confirmFlags } from './confirm.js';
import { CgClient, CreditGovernor, type CgFetch } from '../cg/client.js';
import { getAddressDecoder } from '@solana/kit';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const REDIS = process.env.SCRY_TEST_REDIS_URL;
const M1 = '3ssjFWv3QX4ni9GE4rkUV41yZk1AFeryJjQ36BdZRB5F';
const M2 = 'BPSNNGDxoCyzDn29YgroS3MV4dqku18a2gAkKciiWyNL';
const SGT_A = 'GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te';
const SGT_B = 'Cb5WLA8BdUNvXxML7cFzWvWnSFFC9pc6x3xyTZxmyRHH';
const W_A = '11111111111111111111111111111112', W_B = '11111111111111111111111111111113';
const W_NONE = '11111111111111111111111111111114';
const TOKEN = 'install-1';

describe.skipIf(!DB || !REDIS)('Crowd Radar (Postgres + Redis)', () => {
  const jwt = generateKeyPairSync('ed25519').privateKey;
  const prefix = `t${randomBytes(4).toString('hex')}:`;
  let tdb: Awaited<ReturnType<typeof createTestDb>>, pg: Awaited<ReturnType<typeof createTestDb>>['pg'], redis: Redis, db: PostgresJsDatabase, app: FastifyInstance;

  const bearer = async (wallet: string) => `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(wallet).setExpirationTime('5m').sign(jwt)}`;
  const vote = async (wallet: string, body: unknown) =>
    app.inject({ method: 'POST', url: '/v1/radar/votes', headers: { authorization: await bearer(wallet) }, payload: body as object });
  const summary = (mint: string) => app.inject({ method: 'GET', url: `/v1/radar/token/${mint}`, headers: { 'x-install-token': TOKEN } });
  const rows = (mint: string) => pg`select * from votes where mint = ${mint} order by sgt_mint`;

  beforeAll(async () => {
    tdb = await createTestDb(DB!, { max: 16 });
    pg = tdb.pg;
    db = drizzle(pg);
    redis = new Redis(REDIS!);
    await db.insert(installs).values({ installToken: TOKEN });
    await db.insert(sgtClaims).values([{ sgtMint: SGT_A, wallet: W_A }, { sgtMint: SGT_B, wallet: W_B }]);
    app = buildApp({
      pingDb: async () => 1, pingRedis: async () => 1,
      auth: { db, redis, jwtKey: jwt, domain: 'd', uri: 'u', prefix, sgtMints: async () => [] },
    });
  });
  afterAll(async () => {
    await app.close();
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    await tdb.drop();
    redis.disconnect();
  });

  it('AC-24: one vote per (SGT mint, token mint); a repeat overwrites and adds no row', async () => {
    const r = await vote(W_A, { mint: M1, label: 'safe' });
    expect(r.statusCode).toBe(200);
    expect(routes.radarVote.response.parse(r.json())).toEqual({ weighted: true });
    expect((await vote(W_A, { mint: M1, label: 'danger' })).statusCode).toBe(200);
    const all = await rows(M1);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ sgt_mint: SGT_A, wallet: W_A, label: 'danger' });
    expect(await db.select().from(votes)).toHaveLength(1);
  });

  it('two different SGTs on one mint count separately; the summary parses and has the fixture shape', async () => {
    await vote(W_B, { mint: M1, label: 'clone' });
    const r = await summary(M1);
    expect(r.statusCode).toBe(200);
    const s = routes.radarToken.response.parse(r.json());
    expect(s).toMatchObject({ mint: M1, votes: { danger: 1, clone: 1, safe: 0 }, savingFlags: 0, checks1h: 0, checks24h: 0, sgtCheckers24h: 0 });
    expect(Object.keys(s).sort()).toEqual(Object.keys(routes.radarToken.response.parse(fixture)).filter((k) => k !== 'savingFlagIds').sort());
  });

  // ADR-0019: the route table says jwt; the route is registered with the jwt guard directly, as buildApp does
  describe('auth kind jwt: vote without SGT (ADR-0019)', () => {
    const M3 = '11111111111111111111111111111119';
    const W_STALE = '11111111111111111111111111111120', SGT_STALE = '11111111111111111111111111111123';
    let lookup: () => Promise<string[]> = async () => [];
    let calls = 0;
    let jwtApp: FastifyInstance;
    const cast = async (wallet: string, body: object) =>
      jwtApp.inject({ method: 'POST', url: '/v1/radar/votes', headers: { authorization: await bearer(wallet) }, payload: body });
    beforeAll(async () => {
      jwtApp = Fastify();
      installErrorHandlers(jwtApp);
      const a = createAuth({ db, redis, jwtKey: jwt, domain: 'd', uri: 'u', prefix, sgtMints: async () => { calls++; return lookup(); } });
      void jwtApp.register(radarRoutes, { installAuth: a.installAuth, voteAuth: a.guard.jwt, resolveSgt: a.resolveSgt, deps: { db, redis, prefix } });
      await jwtApp.ready();
    });
    afterAll(() => jwtApp.close());

    it('AC-24: no SGT gives 200 weighted:false; the vote is stored and the summary does not change', async () => {
      const before = await radarSummary(db, M3);
      const r = await cast(W_NONE, { mint: M3, label: 'danger' });
      expect([r.statusCode, routes.radarVote.response.parse(r.json())]).toEqual([200, { weighted: false }]);
      expect((await rows(M3)).map((x) => x.sgt_mint)).toEqual([`${UNWEIGHTED_PREFIX}${W_NONE}`]);
      expect(await radarSummary(db, M3)).toEqual(before);
      await db.insert(xrayViews).values({ sgtMint: `${UNWEIGHTED_PREFIX}${W_NONE}`, mint: M3, hourBucket: new Date() });
      expect(await radarSummary(db, M3)).toEqual(before);
    });

    it('a second unweighted vote from the same wallet for the same mint replaces the first', async () => {
      await cast(W_NONE, { mint: M3, label: 'safe' });
      const all = await rows(M3);
      expect(all).toHaveLength(1);
      expect(all[0]!.label).toBe('safe');
    });

    it('with an SGT: weighted:true and the summary counts it', async () => {
      const r = await cast(W_A, { mint: M3, label: 'clone' });
      expect(r.json()).toEqual({ weighted: true });
      expect((await radarSummary(db, M3)).votes).toEqual({ danger: 0, clone: 1, safe: 0 });
    });

    it('an SGT check that throws or hangs answers 503 and records no vote', async () => {
      await db.insert(sgtClaims).values({ sgtMint: SGT_STALE, wallet: W_STALE });
      await pg`update sgt_claims set verified_at = now() - interval '2 days' where sgt_mint = ${SGT_STALE}`;
      const M4 = '11111111111111111111111111111121';
      for (const l of [async () => { throw new Error('boom'); }, () => new Promise<string[]>(() => {})]) {
        lookup = l;
        const r = await cast(W_STALE, { mint: M4, label: 'safe' });
        expect([r.statusCode, ApiError.parse(r.json()).error.code]).toEqual([503, 'rpc_unavailable']);
      }
      expect(await rows(M4)).toHaveLength(0);
      expect(calls).toBeGreaterThan(0);
    });

    it('the hourly limit applies to an unweighted voter', async () => {
      const W = '11111111111111111111111111111122';
      await redis.set(`${prefix}rl:vote:${UNWEIGHTED_PREFIX}${W}`, '30', 'EX', 3600);
      const r = await cast(W, { mint: M3, label: 'safe' });
      expect([r.statusCode, ApiError.parse(r.json()).error.code]).toEqual([429, 'rate_limited']);
    });
  });

  it('confirmed danger flags are counted; changing the label drops the confirmation', async () => {
    await pg`update votes set confirmed_at = now() where sgt_mint = ${SGT_A} and mint = ${M1}`;
    expect((await radarSummary(db, M1)).savingFlags).toBe(1);
    await vote(W_A, { mint: M1, label: 'danger' });
    expect((await radarSummary(db, M1)).savingFlags).toBe(1);
    await vote(W_A, { mint: M1, label: 'safe' });
    expect((await radarSummary(db, M1)).savingFlags).toBe(0);
  });

  it('invalid mint or body: 400 invalid_mint / bad_request, nothing stored', async () => {
    const code = async (r: { statusCode: number; json(): unknown }) => [r.statusCode, ApiError.parse(r.json()).error.code];
    expect(await code(await vote(W_A, { mint: 'not-a-mint', label: 'safe' }))).toEqual([400, 'invalid_mint']);
    expect(await code(await vote(W_A, { label: 'safe' }))).toEqual([400, 'invalid_mint']);
    expect(await code(await vote(W_A, { mint: M2, label: 'nope' }))).toEqual([400, 'bad_request']);
    expect(await code(await summary('xyz'))).toEqual([400, 'invalid_mint']);
    expect(await rows(M2)).toHaveLength(0);
  });

  it('a session without an SGT votes unweighted (ADR-0019); no token is 401; summary needs an install token', async () => {
    const M5 = '11111111111111111111111111111124';
    const r = await vote(W_NONE, { mint: M5, label: 'safe' });
    expect([r.statusCode, routes.radarVote.response.parse(r.json())]).toEqual([200, { weighted: false }]);
    expect((await rows(M5)).map((x) => x.sgt_mint)).toEqual([`${UNWEIGHTED_PREFIX}${W_NONE}`]);
    expect((await radarSummary(db, M5)).votes).toEqual({ danger: 0, clone: 0, safe: 0 });
    expect((await app.inject({ method: 'POST', url: '/v1/radar/votes', payload: { mint: M2, label: 'safe' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: `/v1/radar/token/${M2}` })).statusCode).toBe(401);
  });

  it('the SGT identity comes from the session: extra body fields are ignored', async () => {
    await vote(W_B, { mint: M2, label: 'safe', sgtMint: SGT_A, wallet: W_A });
    expect((await rows(M2)).map((x) => x.sgt_mint)).toContain(SGT_B);
    expect((await rows(M2)).map((x) => x.sgt_mint)).not.toContain(SGT_A);
  });

  it('concurrent repeats of one vote leave one row', async () => {
    const mint = '11111111111111111111111111111116';
    const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => vote(W_A, { mint, label: i % 2 ? 'safe' : 'danger' })));
    expect(rs.every((r) => r.statusCode === 200)).toBe(true);
    expect(await rows(mint)).toHaveLength(1);
  });

  describe('24 h SGT re-check', () => {
    const calls = { n: 0 };
    let lookup: () => Promise<string[]> = async () => [];
    const WS = '11111111111111111111111111111117', SGT_S = 'So11111111111111111111111111111111111111112';
    let stale: FastifyInstance;
    const castVote = async () => stale.inject({ method: 'POST', url: '/v1/radar/votes', headers: { authorization: await bearer(WS) }, payload: { mint: M2, label: 'safe' } });
    const age = () => pg`update sgt_claims set verified_at = now() - interval '2 days' where sgt_mint = ${SGT_S}`;
    beforeAll(() => {
      stale = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth: { db, redis, jwtKey: jwt, domain: 'd', uri: 'u', prefix, sgtMints: async () => { calls.n++; return lookup(); } } });
    });
    afterAll(() => stale.close());

    it('a stale claim still held is refreshed', async () => {
      await db.insert(sgtClaims).values({ sgtMint: SGT_S, wallet: WS });
      await age();
      lookup = async () => [SGT_S]; calls.n = 0;
      expect((await castVote()).statusCode).toBe(200);
      expect((await pg`select verified_at > now() - interval '1 minute' as fresh from sgt_claims where sgt_mint = ${SGT_S}`)[0]!.fresh).toBe(true);
      expect(calls.n).toBe(1);
      expect((await castVote()).statusCode).toBe(200);
      expect(calls.n).toBe(1); // fresh claim: no RPC
    });

    it('an RPC error or a hang answers 503 rpc_unavailable', async () => {
      await age();
      lookup = async () => { throw new Error('boom'); };
      let r = await castVote();
      expect([r.statusCode, ApiError.parse(r.json()).error.code]).toEqual([503, 'rpc_unavailable']);
      lookup = () => new Promise<string[]>(() => {}); // never settles
      const t = Date.now();
      r = await castVote();
      expect([r.statusCode, ApiError.parse(r.json()).error.code]).toEqual([503, 'rpc_unavailable']);
      expect(Date.now() - t).toBeLessThan(6000);
    });

    it('a mint no longer held loses its claim: three attempts, one RPC call, all 200 weighted:false under unweighted:<wallet>', async () => {
      lookup = async () => []; calls.n = 0;
      for (let i = 0; i < 3; i++) {
        const r = await castVote();
        expect([r.statusCode, r.json()]).toEqual([200, { weighted: false }]);
      }
      expect(calls.n).toBe(1);
      expect(await pg`select 1 from sgt_claims where sgt_mint = ${SGT_S}`).toHaveLength(0);
      expect(await pg`select 1 from votes where sgt_mint = ${`${UNWEIGHTED_PREFIX}${WS}`} and mint = ${M2}`).toHaveLength(1);
    });
  });

  it('checks1h covers the current and the previous hour bucket, not older ones', async () => {
    const mint = '11111111111111111111111111111118';
    await pg`insert into xray_views (sgt_mint, mint, hour_bucket) values
      (${SGT_A}, ${mint}, date_trunc('hour', now() - interval '1 hour')), (${SGT_B}, ${mint}, date_trunc('hour', now() - interval '2 hour'))`;
    expect(await radarSummary(db, mint)).toMatchObject({ checks1h: 1, checks24h: 2, sgtCheckers24h: 2 });
  });

  it('votes are rate limited per SGT', async () => {
    const key = `${prefix}rl:vote:${SGT_A}`;
    await redis.set(key, '30', 'EX', 3600);
    const r = await vote(W_A, { mint: M2, label: 'safe' });
    expect([r.statusCode, ApiError.parse(r.json()).error.code]).toEqual([429, 'rate_limited']);
    await redis.del(key);
  });
});

describe.skipIf(!DB || !REDIS)('Crowd Radar vote baseline (fake CoinGecko)', () => {
  const jwt = generateKeyPairSync('ed25519').privateKey;
  const prefix = `t${randomBytes(4).toString('hex')}:`;
  const mint = getAddressDecoder().decode(randomBytes(32));
  let tdb: Awaited<ReturnType<typeof createTestDb>>, redis: Redis, db: PostgresJsDatabase, app: FastifyInstance;
  const quote = { price: 100, reserve: 1000 };
  const cache = new Map<string, string>();
  let info: 'hang' | { developer_address?: string } = {}; // the token info answer (the creator of the token)
  const fetch: CgFetch = async (url) => url.includes('/info')
    ? info === 'hang' ? new Promise<never>(() => {}) : { status: 200, headers: { get: () => null }, json: async () => ({ data: { attributes: info } }) }
    : ({ status: 200, headers: { get: () => null }, json: async () => ({ data: [{ attributes: { address: mint, price_usd: String(quote.price), total_reserve_in_usd: String(quote.reserve) } }] }) });
  const cg = new CgClient({ apiKey: 'k', cache: { get: async (k) => cache.get(k) ?? null, set: async (k, v) => { cache.set(k, v); } }, governor: new CreditGovernor(100_000), fetch, sleep: async () => {} });
  const vote = async (label = 'danger') => {
    const t = await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(W_A).setExpirationTime('5m').sign(jwt);
    return app.inject({ method: 'POST', url: '/v1/radar/votes', headers: { authorization: `Bearer ${t}` }, payload: { mint, label } });
  };
  const row = async () => (await tdb.pg`select price_at_vote, liquidity_at_vote, updated_at, confirmed_at from votes where mint = ${mint}`)[0]!;

  beforeAll(async () => {
    tdb = await createTestDb(DB!);
    db = drizzle(tdb.pg);
    redis = new Redis(REDIS!);
    await db.insert(sgtClaims).values({ sgtMint: SGT_A, wallet: W_A });
    app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, cg, auth: { db, redis, jwtKey: jwt, domain: 'd', uri: 'u', prefix, sgtMints: async () => [] } });
  });
  afterAll(async () => {
    await app.close();
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    await tdb.drop(); redis.disconnect();
  });

  it('a weighted danger vote stores the price and liquidity at vote time; a safe vote stores none', async () => {
    expect((await vote()).statusCode).toBe(200);
    expect(await row()).toMatchObject({ price_at_vote: '100', liquidity_at_vote: 1000 });
    await vote('safe');
    expect(await row()).toMatchObject({ price_at_vote: null, liquidity_at_vote: null });
  });

  it('a flag written by the vote route (database clock, microseconds) is confirmed by the job on a fall, and the job reports it', async () => {
    quote.price = 100; quote.reserve = 1000; cache.clear();
    await tdb.pg`delete from votes where mint = ${mint}`;
    const rl = await redis.keys(`${prefix}rl:*`); if (rl.length) await redis.del(...rl);
    await vote();
    await tdb.pg`update votes set updated_at = date_trunc('milliseconds', now() - interval '1 hour') + interval '457 microseconds' where mint = ${mint}`; // sub-millisecond part, whatever the clock gave
    expect(Number((await tdb.pg`select extract(microseconds from updated_at)::bigint % 1000 as us from votes where mint = ${mint}`)[0]!.us)).toBeGreaterThan(0);
    quote.price = 10; quote.reserve = 100; cache.clear();
    expect(await confirmFlags({ db, cg })).toMatchObject({ confirmed: 1 });
    expect((await row()).confirmed_at).not.toBeNull();
    await tdb.pg`delete from votes where mint = ${mint}`; quote.price = 100; quote.reserve = 1000; cache.clear(); // leave nothing for the next test
  });

  it('a re-vote after a crash reads fresh (not the cached pre-crash value), resets the baseline and the window, and is not confirmed', async () => {
    await vote();
    await confirmFlags({ db, cg }); // primes the 60 s cache with the pre-crash price
    expect(cache.size).toBeGreaterThan(0);
    await tdb.pg`update votes set updated_at = now() - interval '23 hours' where mint = ${mint}`;
    const before = new Date((await row()).updated_at as string);
    quote.price = 10; quote.reserve = 100; // the crash; the cache still holds price 100
    await vote();
    const after = await row();
    expect(after).toMatchObject({ price_at_vote: '10', liquidity_at_vote: 100 });
    expect(new Date(after.updated_at as string).getTime()).toBeGreaterThan(before.getTime() + 20 * 3600_000);
    cache.clear();
    await confirmFlags({ db, cg });
    expect((await row()).confirmed_at).toBeNull();
  });

  describe('SPEC 9.2: the creator of the token votes as an unweighted wallet (decided at vote time)', () => {
    const keys = async () => (await tdb.pg`select sgt_mint from votes where mint = ${mint}`).map((r) => r.sgt_mint as string);
    beforeEach(async () => { await tdb.pg`delete from votes where mint = ${mint}`; cache.clear(); const rl = await redis.keys(`${prefix}rl:*`); if (rl.length) await redis.del(...rl); });

    it('the creator\'s danger vote answers weighted:false, is stored under the unweighted key with no baseline, is never counted or confirmed', async () => {
      info = { developer_address: W_A };
      const r = await vote();
      expect([r.statusCode, r.json()]).toEqual([200, { weighted: false }]);
      expect(await keys()).toEqual([`unweighted:${W_A}`]);
      expect(await row()).toMatchObject({ price_at_vote: null, liquidity_at_vote: null });
      await tdb.pg`update votes set updated_at = now() - interval '1 hour' where mint = ${mint}`;
      quote.price = 1; quote.reserve = 1; // a crash that would confirm a real flag
      await confirmFlags({ db, cg });
      expect((await row()).confirmed_at).toBeNull();
      expect((await radarSummary(db, mint)).votes).toEqual({ danger: 0, clone: 0, safe: 0 });
    });

    it('an old weighted vote of the creator is removed when the creator votes again', async () => {
      info = { developer_address: 'someone-else' };
      await vote();
      expect(await keys()).toEqual([SGT_A]);
      cache.clear();
      info = { developer_address: W_A };
      await vote('safe');
      expect(await keys()).toEqual([`unweighted:${W_A}`]);
      expect((await radarSummary(db, mint)).votes).toEqual({ danger: 0, clone: 0, safe: 0 });
    });

    it('votes refused with 429 make no token info call', async () => {
      let infoCalls = 0;
      const was = cg.get.bind(cg);
      cg.get = ((p: string, ...r: never[]) => { if (p.includes('/info')) infoCalls++; return (was as (...a: unknown[]) => unknown)(p, ...r); }) as typeof cg.get;
      try {
        info = { developer_address: 'someone-else' };
        const codes: number[] = [];
        for (let i = 0; i < VOTES_PER_SGT_HOUR + 5; i++) { cache.clear(); codes.push((await vote()).statusCode); }
        const refused = codes.filter((c) => c === 429).length;
        expect(refused).toBe(5);
        expect(infoCalls).toBe(VOTES_PER_SGT_HOUR); // one per accepted vote, none for the 5 refused
      } finally { cg.get = was; }
    });

    it('another voter on the same token is weighted as usual', async () => {
      info = { developer_address: 'someone-else' };
      expect((await vote()).json()).toEqual({ weighted: true });
      expect(await keys()).toEqual([SGT_A]);
    });

    it('token info that cannot be read within the budget: the vote is accepted as usual (documented limit)', async () => {
      info = 'hang';
      const r = await vote();
      expect([r.statusCode, r.json()]).toEqual([200, { weighted: true }]);
      info = {};
    });
  });
});
