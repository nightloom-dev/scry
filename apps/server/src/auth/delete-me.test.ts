import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { getAddressDecoder } from '@solana/kit';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { SignJWT } from 'jose';
import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import { sha256 as sha } from './delete-me.js';
import * as S from '../db/schema.js';
import { createTestDb } from '../testdb.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const REDIS = process.env.SCRY_TEST_REDIS_URL;
// tables with nothing per user: not seeded (still searched after the deletion)
const SHARED = new Set(['token_index', 'rwa_mints', 'xray_verdicts', 'insider_sets', 'wallet_calls', 'credits_usage', '__drizzle_migrations']);

describe.skipIf(!DB || !REDIS)('DELETE /v1/me (Postgres + Redis)', () => {
  const jwt = generateKeyPairSync('ed25519').privateKey;
  let tdb: Awaited<ReturnType<typeof createTestDb>>, pg: postgres.Sql, redis: Redis, db: PostgresJsDatabase, app: FastifyInstance;
  const prefix = `t${randomBytes(4).toString('hex')}:`;
  const rnd = () => randomBytes(6).toString('hex');

  beforeAll(async () => {
    tdb = await createTestDb(DB!);
    pg = tdb.pg;
    db = drizzle(pg);
    redis = new Redis(REDIS!);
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

  /** Per table of the schema (shared ones included): the rows whose text form contains any needle (wallet, SGT mint, install token, watch and incident ids, exit signature). */
  async function hits(needles: string[]): Promise<Record<string, number>> {
    const tables = (await pg`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`).map((r) => r.table_name as string);
    const out: Record<string, number> = {};
    for (const t of tables) {
      const [r] = await pg.unsafe(`select count(*)::int as n from "${t}" x where ${needles.map((_, i) => `x::text like $${i + 1}`).join(' or ')}`, needles.map((n) => `%${n}%`));
      out[t] = r!.n as number;
    }
    return out;
  }

  async function seed() {
    const w = getAddressDecoder().decode(randomBytes(32)), sgt = `S${rnd()}`, install = `I${rnd()}`, other = `O${rnd()}`;
    const refresh = randomBytes(16).toString('hex');
    const [v] = await db.insert(S.xrayVerdicts).values({ mint: 'M', level: 'ok', score: 1, payload: {}, hash: rnd(), rulesVersion: '1' }).returning();
    // an account that existed before the test started (a row born inside the marker's second would read as "came back")
    await db.insert(S.users).values({ wallet: w, createdAt: new Date(Date.now() - 3600e3) });
    await db.insert(S.installs).values({ installToken: install, wallet: w });
    await db.insert(S.devices).values({ installToken: install, fcmToken: `F${rnd()}` });
    await db.insert(S.sessions).values({ refreshHash: sha(refresh), wallet: w, expiresAt: new Date(Date.now() + 3600e3) });
    await db.insert(S.sgtClaims).values({ sgtMint: sgt, wallet: w });
    await db.insert(S.xrayViews).values({ sgtMint: sgt, mint: 'M', hourBucket: new Date() });
    await db.insert(S.receipts).values({ hash: rnd(), verdictId: v!.id, wallet: w });
    await db.insert(S.votes).values([{ sgtMint: sgt, mint: 'M', label: 'safe', wallet: w }, { sgtMint: `unweighted:${w}`, mint: 'M', label: 'safe', wallet: w }]);
    await db.insert(S.tips).values([
      { signature: rnd(), voteRef: 'r', fromWallet: w, toWallet: other, amount: 1n },
      { signature: rnd(), voteRef: 'r', fromWallet: other, toWallet: w, amount: 2n },
      { signature: `SELF${w}`, voteRef: 'r', fromWallet: w, toWallet: w, amount: 3n },
    ]);
    const [watch] = await db.insert(S.watches).values({ wallet: w, mint: 'M', dex: 'damm', cluster: 'devnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED' }).returning();
    const [inc] = await db.insert(S.incidents).values({ watchId: watch!.id, level: '3', signals: [], headline: {}, callStatus: 'pending' }).returning();
    await db.insert(S.incidentEvents).values({ incidentId: inc!.id, kind: 'signal', data: {} });
    const exSig = `X${rnd()}`;
    await db.insert(S.executions).values({ watchId: watch!.id, incidentId: inc!.id, stage: 'A', signature: exSig, status: 'confirmed' });
    // keeper rows carry no wallet, only the incident id / exit signature
    await db.insert(S.auditLog).values([
      { action: 'keeper.saved', data: { incidentId: inc!.id, checkpoint: 1 } }, { action: 'keeper.backfill', data: { signature: exSig } },
    ]);
    await db.insert(S.xrayViews).values({ sgtMint: `unweighted:${w}`, mint: 'M', hourBucket: new Date() });
    await db.insert(S.drills).values({ wallet: w, packSlug: 'p', status: 'done' });
    await db.insert(S.skrPayments).values({ signature: rnd(), wallet: w, purpose: 'pro', amount: 1n });
    await db.insert(S.entitlements).values({ wallet: w, tier: 'pro', source: 'skr' });
    await db.insert(S.auditLog).values({ wallet: w, action: 'guard.arm.prepare', data: { guardId: 'G' } });
    await redis.set(`${prefix}rl:vote:unweighted:${w}`, '3', 'EX', 600);
    await redis.set(`${prefix}rl:vote:${sgt}`, '3', 'EX', 600);
    await redis.set(`${prefix}rl:tip:${w}`, '3', 'EX', 600);
    for (const c of ['mainnet', 'devnet']) for (const k of ['rl:quote', 'rl:quote-min']) await redis.set(`${prefix}${k}:${c}:${w}`, '3', 'EX', 600);
    const iat = Math.floor(Date.now() / 1000) - 5; // issued before the deletion, whatever the clock resolution
    const access = await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(w).setIssuedAt(iat).setExpirationTime(iat + 900).sign(jwt);
    // the install row stays (signed out), so its token is not searched after the deletion
    return { w, sgt, install, refresh, access, needles: [w, sgt, install, watch!.id, inc!.id, exSig], after: [w, sgt, watch!.id, inc!.id, exSig] };
  }
  const del = (token?: string) => app.inject({ method: 'DELETE', url: '/v1/me', headers: token ? { authorization: `Bearer ${token}` } : {} });
  const refreshWith = (t: string) => app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: t } });
  const jwtRoute = (token: string) => app.inject({ url: '/v1/incidents', headers: { authorization: `Bearer ${token}` } });

  it('removes every trace of the caller, keeps the other wallet, kills both tokens, is idempotent', async () => {
    const a = await seed(), b = await seed();
    // the helper finds A in every per-user table before: a table added later and left unseeded fails here
    const before = await hits(a.needles);
    for (const [t, n] of Object.entries(before).filter(([t]) => !SHARED.has(t))) expect(n, `table ${t} has no seeded row of the wallet`).toBeGreaterThan(0);
    const bBefore = await hits(b.needles);
    expect((await jwtRoute(a.access)).statusCode).not.toBe(401);

    const r = await del(a.access);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true });

    expect(Object.entries(await hits(a.after)).filter(([, n]) => n > 0)).toEqual([]);
    expect(await hits(b.needles)).toEqual(bBefore);
    expect(await redis.exists(`${prefix}rl:vote:unweighted:${a.w}`, `${prefix}rl:vote:${a.sgt}`, `${prefix}rl:tip:${a.w}`)).toBe(0);
    const quoteKeys = (w: string) => ['mainnet', 'devnet'].flatMap((c) => ['rl:quote', 'rl:quote-min'].map((k) => `${prefix}${k}:${c}:${w}`));
    expect(await redis.exists(...quoteKeys(a.w))).toBe(0); // quote limits, all clusters and both windows
    expect(await redis.exists(...quoteKeys(b.w))).toBe(4);
    expect(await redis.exists(`${prefix}rl:vote:unweighted:${b.w}`, `${prefix}rl:vote:${b.sgt}`, `${prefix}rl:tip:${b.w}`)).toBe(3);
    // audit rows stay, without the wallet
    expect((await pg`select count(*)::int as n from audit_log where action = 'guard.arm.prepare' and wallet is null`)[0]!.n).toBeGreaterThan(0);

    expect((await jwtRoute(a.access)).statusCode).toBe(401);
    expect((await refreshWith(a.refresh)).statusCode).toBe(401);
    expect((await jwtRoute(b.access)).statusCode).not.toBe(401);

    const again = await del(a.access);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ ok: true });
    expect(await hits(b.needles)).toEqual(bBefore);
  });

  const sameApp = (r: Redis) => buildApp({
    pingDb: async () => 1, pingRedis: async () => 1,
    auth: { db, redis: r, jwtKey: jwt, domain: 'd', uri: 'u', prefix, sgtMints: async () => [] },
  });
  /** The real Redis with `get` and/or `set` failing. */
  const broken = (fns: string[]) => new Proxy(redis, {
    get: (t, k) => fns.includes(k as string) ? async () => { throw new Error('down'); } : (Reflect.get(t, k) as unknown) instanceof Function ? (Reflect.get(t, k) as (...a: unknown[]) => unknown).bind(t) : Reflect.get(t, k),
  });
  const clean = async () => { const t = Math.floor(Date.now() / 1000); return new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(`C${rnd()}`).setIssuedAt(t).setExpirationTime(t + 900).sign(jwt); };
  const bearerGet = (a: FastifyInstance, token: string, url = '/v1/incidents') => a.inject({ url, headers: { authorization: `Bearer ${token}` } });

  it('Redis down on the lookup: jwt routes pass (fail open); DELETE answers 503 and deletes nothing', async () => {
    const a = await seed();
    const bad = sameApp(broken(['get', 'set']));
    expect((await bearerGet(bad, await clean())).statusCode).toBe(200);
    const before = await hits(a.needles);
    const r = await bad.inject({ method: 'DELETE', url: '/v1/me', headers: { authorization: `Bearer ${a.access}` } });
    expect(r.statusCode).toBe(503);
    expect(await hits(a.needles)).toEqual(before);
    await bad.close();
  });

  it('a garbage marker value passes', async () => {
    const a = await seed();
    await redis.set(`${prefix}deleted:${sha(a.w)}`, 'not-a-number', 'EX', 60);
    expect((await jwtRoute(a.access)).statusCode).not.toBe(401);
  });

  it('the install survives signed out: same install token gets a SIWS challenge after the deletion', async () => {
    const a = await seed();
    expect((await del(a.access)).statusCode).toBe(200);
    const r = await app.inject({ url: '/v1/auth/siws/challenge?cluster=devnet', headers: { 'x-install-token': a.install } });
    expect(r.statusCode).toBe(200);
    expect((await pg`select wallet from installs where install_token = ${a.install}`)[0]!.wallet).toBeNull();
  });

  it('login after deletion (even in the same second) works; the old token neither works nor deletes the new account', async () => {
    const a = await seed();
    expect((await del(a.access)).statusCode).toBe(200);
    // the user signs in again: a new account with a session and a watch
    const refresh = randomBytes(16).toString('hex');
    await db.insert(S.users).values({ wallet: a.w });
    await db.insert(S.sessions).values({ refreshHash: sha(refresh), wallet: a.w, expiresAt: new Date(Date.now() + 3600e3) });
    await db.insert(S.watches).values({ wallet: a.w, mint: 'N', dex: 'damm', cluster: 'devnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED' });
    const rr = await refreshWith(refresh);
    expect(rr.statusCode).toBe(200);
    const fresh = rr.json().accessToken as string;
    expect((await jwtRoute(fresh)).statusCode).toBe(200);
    expect((await jwtRoute(a.access)).statusCode).toBe(401);

    const stale = await del(a.access);
    expect(stale.statusCode).toBe(200);
    expect(stale.json()).toEqual({ ok: true });
    expect((await pg`select count(*)::int as n from watches where wallet = ${a.w}`)[0]!.n).toBe(1);
    expect((await pg`select count(*)::int as n from sessions where wallet = ${a.w}`)[0]!.n).toBeGreaterThan(0);
    expect((await jwtRoute(fresh)).statusCode).toBe(200);
  });

  it('keeps tip rows of other users with the deleted wallet replaced', async () => {
    const a = await seed();
    await del(a.access);
    expect((await pg`select count(*)::int as n from tips where from_wallet = 'deleted' or to_wallet = 'deleted'`)[0]!.n).toBeGreaterThanOrEqual(2);
  });

  const boom = async (on: boolean) => {
    if (on) {
      await pg.unsafe("create or replace function boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$");
      await pg.unsafe('create trigger boom before delete on users for each row execute function boom()');
    } else await pg.unsafe('drop trigger boom on users');
  };
  /** A returning user: a new account row, a session and a watch; the access token comes from a refresh (the real issue()). */
  async function comeBack(w: string, mint: string) {
    const refresh = randomBytes(16).toString('hex');
    await db.insert(S.users).values({ wallet: w }).onConflictDoNothing();
    await db.insert(S.sessions).values({ refreshHash: sha(refresh), wallet: w, expiresAt: new Date(Date.now() + 3600e3) });
    await db.insert(S.watches).values({ wallet: w, mint, dex: 'damm', cluster: 'devnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED' });
    return (await refreshWith(refresh)).json().accessToken as string;
  }
  const watchesOf = async (w: string) => (await pg`select mint from watches where wallet = ${w} order by mint`).map((r) => r.mint as string);

  it('a failed deletion whose marker removal failed too: the retry with the same token deletes', async () => {
    const a = await seed();
    await boom(true);
    const bad = sameApp(broken(['del']));
    const r = await bad.inject({ method: 'DELETE', url: '/v1/me', headers: { authorization: `Bearer ${a.access}` } });
    await boom(false);
    await bad.close();
    expect(r.statusCode).toBe(500);
    expect(await redis.exists(`${prefix}deleted:${sha(a.w)}`)).toBe(1); // the marker is stuck over a live account
    expect((await del(a.access)).statusCode).toBe(200);
    expect(Object.entries(await hits(a.after)).filter(([, n]) => n > 0)).toEqual([]);
  });

  it('a crash between marker and commit (marker written by hand over a live account): DELETE with an older token deletes', async () => {
    const a = await seed();
    await redis.set(`${prefix}deleted:${sha(a.w)}`, String(Math.floor(Date.now() / 1000)), 'EX', 600);
    expect((await del(a.access)).statusCode).toBe(200);
    expect(Object.entries(await hits(a.after)).filter(([, n]) => n > 0)).toEqual([]);
  });

  it('delete, login, delete, login inside one second: no token outlives its deletion, the last login survives an old-token DELETE', async () => {
    const a = await seed();
    expect((await del(a.access)).statusCode).toBe(200);
    const t1 = await comeBack(a.w, 'N1');
    expect((await del(t1)).statusCode).toBe(200); // waits for the clock to pass t1's second, then marks
    expect(await watchesOf(a.w)).toEqual([]);
    expect((await jwtRoute(t1)).statusCode).toBe(401);
    const t2 = await comeBack(a.w, 'N2');
    expect((await jwtRoute(t2)).statusCode).toBe(200);
    const stale = await del(t1);
    expect(stale.statusCode).toBe(200);
    expect(await watchesOf(a.w)).toEqual(['N2']);
    expect((await jwtRoute(t2)).statusCode).toBe(200);
    expect((await jwtRoute(a.access)).statusCode).toBe(401);
  });

  it('answers 401 without a token or with a bad one', async () => {
    expect((await del()).statusCode).toBe(401);
    expect((await del('garbage')).statusCode).toBe(401);
  });

  it('rolls everything back and answers 500 when a delete fails', async () => {
    const a = await seed();
    await boom(true);
    const before = await hits(a.needles);
    const r = await del(a.access);
    await boom(false);
    expect(r.statusCode).toBe(500);
    expect(r.json()).toEqual({ error: { code: 'internal', message: 'internal error' } });
    expect(await hits(a.needles)).toEqual(before);
    expect((await jwtRoute(a.access)).statusCode).not.toBe(401);
  });
});
