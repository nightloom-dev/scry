import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { ApiError, routes } from '@scry/shared';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import { installErrorHandlers } from '../api/errors.js';
import { createAuth } from '../auth/index.js';
import { createTestDb } from '../testdb.js';
import { installs, sgtClaims, votes, xrayViews } from '../db/schema.js';
import fixture from '@scry/shared/fixtures/radarToken.json';
import { UNWEIGHTED_PREFIX } from './config.js';
import { radarRoutes, radarSummary } from './radar.js';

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

  // the route table still says jwt_sgt; ADR-0019 makes it jwt, so register the route with the jwt guard directly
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

  it('a session without an SGT is refused on the vote route; no token is 401; summary needs an install token', async () => {
    const r = await vote(W_NONE, { mint: M2, label: 'safe' });
    expect([r.statusCode, ApiError.parse(r.json()).error.code]).toEqual([403, 'forbidden']);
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

    it('a mint no longer held loses its claim: three attempts, one RPC call, all 403', async () => {
      lookup = async () => []; calls.n = 0;
      for (let i = 0; i < 3; i++) expect((await castVote()).statusCode).toBe(403);
      expect(calls.n).toBe(1);
      expect(await pg`select 1 from sgt_claims where sgt_mint = ${SGT_S}`).toHaveLength(0);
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
