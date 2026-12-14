import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { routes } from '@scry/shared';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../api/app.js';
import { CgClient, CreditGovernor, type CgCache } from '../cg/client.js';
import { loadIdl } from '../guard/ix.js';
import { canonicalJson } from '../receipts/canonical.js';
import type { Rpc } from '../rpc/client.js';
import { createTestDb } from '../testdb.js';
import { MINT, NOW, TOKEN, WALLET, fake, withOver, splMint } from './testkit.js';

const DB = process.env.SCRY_TEST_DATABASE_URL, REDIS = process.env.SCRY_TEST_REDIS_URL;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe.skipIf(!DB || !REDIS)('X-Ray verdict store (Postgres + Redis)', () => {
  const jwt = generateKeyPairSync('ed25519').privateKey;
  const receiptKey = generateKeyPairSync('ed25519').privateKey;
  const prefix = `t${randomBytes(4).toString('hex')}:`;
  let tdb: Awaited<ReturnType<typeof createTestDb>>, redis: Redis, db: PostgresJsDatabase, app: FastifyInstance, broken: FastifyInstance;
  const cgCalls: string[] = [];
  let inserts = 0, brokenLog = '';
  const mem = new Map<string, string>();
  const cache: CgCache = { get: async (k) => mem.get(k) ?? null, set: async (k, v) => { mem.set(k, v); } };
  const rpc = { getLatestBlockhash: () => ({ send: async () => ({ value: { blockhash: 'GV5TqxnZEY6L73DbejRPf8ZcGBq4rEEoh2Vqa9fqbmCc', lastValidBlockHeight: 1n } }) }) } as unknown as Rpc;
  const bearer = async (w: string) => `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(w).setExpirationTime('5m').sign(jwt)}`;
  const xray = (a: FastifyInstance, path = `/v1/xray/token/${MINT}`, extra: Record<string, string> = {}) =>
    a.inject({ method: 'GET', url: path, headers: { 'x-install-token': TOKEN, ...extra } });
  const rows = async () => tdb.pg`select id, hash, payload from xray_verdicts`;

  const mk = (database: PostgresJsDatabase, opts: Parameters<typeof buildApp>[1] = {}) => {
    const f = fake(withOver([]));
    const cg = new CgClient({ apiKey: 'k', cache, governor: new CreditGovernor(100_000), fetch: async (u, i) => { cgCalls.push(u); return f.fetch(u, i); }, sleep: async () => {}, now: () => NOW });
    const auth = { db: database, redis, jwtKey: jwt, domain: 'd', uri: 'u', prefix, sgtMints: async () => [], installExists: async (t: string) => t === TOKEN };
    return buildApp({
      pingDb: async () => 1, pingRedis: async () => 1, auth: auth as never, cg, xray: { now: () => NOW, mintAccount: splMint },
      trade: { db: database, rpc: () => rpc, idl: loadIdl(), findPool: async () => null, confirmWaitMs: 0, confirmPollMs: 1 },
      receipts: { key: receiptKey, baseUrl: 'https://scry.example', cluster: 'mainnet' },
    }, opts);
  };

  beforeAll(async () => {
    tdb = await createTestDb(DB!);
    db = drizzle(tdb.pg, { logger: { logQuery: (q) => { if (/insert into "xray_verdicts"/i.test(q)) inserts++; } } });
    redis = new Redis(REDIS!);
    app = mk(db);
    // an insert into xray_verdicts fails; everything else works
    const bad = new Proxy(db, { get: (t, p, r) => (p === 'insert' ? () => { throw new Error('db down'); } : Reflect.get(t, p, r)) });
    broken = mk(bad as PostgresJsDatabase, { logger: { level: 'warn', stream: { write: (m: string) => { brokenLog += m; } } } });
  });
  afterAll(async () => {
    await app.close(); await broken.close();
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    await tdb.drop(); redis.disconnect();
  });

  it('fast path: verdict.id is the row id, one insert, no extra CoinGecko call; a receipt for it works and /r/{hash} shows it', async () => {
    const r = await xray(app);
    expect(r.statusCode).toBe(200);
    const body = routes.xrayToken.response.parse(r.json());
    expect(body.verdict.id).toMatch(UUID);
    expect(inserts).toBe(1);
    expect(cgCalls).toHaveLength(3); // info + market + the top_traders prefetch, as without the store
    expect(cgCalls.filter((u) => u.includes('top_traders'))).toHaveLength(1);
    const [row] = await rows();
    expect(row!.id).toBe(body.verdict.id);
    const stored = { ...body.verdict, id: undefined };
    expect(canonicalJson(row!.payload)).toBe(canonicalJson(JSON.parse(JSON.stringify(stored))));
    const rc = await app.inject({ method: 'POST', url: '/v1/receipts', headers: { authorization: await bearer(WALLET) }, payload: { verdictId: body.verdict.id } });
    expect(rc.statusCode).toBe(200);
    const receipt = routes.receipt.response.parse(rc.json());
    expect(receipt.payload).toMatchObject({ mint: MINT, level: body.verdict.level, score: body.verdict.score, headlineKey: body.verdict.headline.key, dataAsOf: body.verdict.dataAsOf });
    const page = await app.inject({ url: `/r/${receipt.hash}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain(MINT);
    expect(page.body).toContain(receipt.payload.verdictHash);
  });

  it('the same verdict again (cached CoinGecko answer) gives the same id and no second row; personal is not hashed', async () => {
    const a = (await xray(app)).json().verdict.id;
    const b = (await xray(app, `/v1/xray/token/${MINT}`, { authorization: await bearer(WALLET) })).json().verdict.id;
    expect(b).toBe(a);
    expect(await rows()).toHaveLength(1);
  });

  it('a repeat of the same verdict moves created_at to now (the newest level reads as fresh)', async () => {
    await tdb.pg`update xray_verdicts set created_at = now() - interval '3 hours'`;
    const before = Date.now();
    await xray(app);
    const [r] = await tdb.pg`select created_at from xray_verdicts`;
    expect(new Date(r!.created_at).getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it('insert and repeat both take the Node clock, not the database clock', async () => {
    await tdb.pg`delete from receipts`;
    await tdb.pg`delete from xray_verdicts`;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const t1 = Date.UTC(2031, 0, 1), t2 = Date.UTC(2031, 0, 2); // far from the database's real now()
      vi.setSystemTime(t1);
      await xray(app);
      expect(new Date((await tdb.pg`select created_at from xray_verdicts`)[0]!.created_at).getTime()).toBe(t1);
      vi.setSystemTime(t2);
      await xray(app);
      expect(new Date((await tdb.pg`select created_at from xray_verdicts`)[0]!.created_at).getTime()).toBe(t2);
    } finally { vi.useRealTimers(); }
  });

  it('deep path stores too, and a repeat reuses its row', async () => {
    const url = `/v1/xray/token/${MINT}/deep?wallet=${WALLET}`;
    const a = routes.xrayTokenDeep.response.parse((await xray(app, url, { authorization: await bearer(WALLET) })).json());
    const b = routes.xrayTokenDeep.response.parse((await xray(app, url)).json());
    expect(a.verdict.id).toMatch(UUID);
    expect(b.verdict.id).toBe(a.verdict.id);
    const all = await rows();
    expect(all).toHaveLength(2);
    expect(JSON.stringify(all.map((x) => x.payload))).not.toContain('holdingAmount'); // nothing personal in a stored verdict
    expect((await tdb.pg`select id from xray_verdicts where id = ${a.verdict.id}`)).toHaveLength(1);
  });

  it('a database failure keeps the old id, logs one warn and still answers 200', async () => {
    const r = await xray(broken);
    expect(r.statusCode).toBe(200);
    expect(r.json().verdict.id).toBe(`v_${MINT.slice(0, 8)}`);
    expect(brokenLog.split('\n').filter((l) => l.includes('xray verdict not stored'))).toHaveLength(1);
    expect(routes.xrayToken.response.safeParse(r.json()).success).toBe(true);
  });
});
