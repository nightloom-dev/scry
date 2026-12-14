import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { routes } from '@scry/shared';
import { address, generateKeyPairSigner, getAddressDecoder, getAddressEncoder, getBase58Decoder, getBase64Decoder } from '@solana/kit';
import { eq, sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import { CgClient, CreditGovernor } from '../cg/client.js';
import { devices, drills, executions, incidents, installs, watches } from '../db/schema.js';
import { guardPda } from '../guard/ix.js';
import { fakeRpc, idl, MINT, OWNER, POOL, PROGRAM, VAULT_A, VAULT_B } from '../keeper/testkit.js';
import { createTestDb } from '../testdb.js';
import { WSOL } from '../dex/damm-v2.js';
import { composeWorker } from '../worker/compose.js';
import { PoolFeed } from '../worker/pool-feed.js';
import { loadWatches } from '../worker/watchlist.js';
import type { Rpc } from '../rpc/client.js';
import type { DrillChain } from './chain.js';
import { DRILL_UP_KEY } from './config.js';
import { createDrillJob } from './job.js';
import { loadDrillPacks, type DrillPack } from './packs.js';
import { REMOVAL_AT, writeTestPack } from './testpack.js';
import { savedPer100 } from './view.js';

const DB = process.env.SCRY_TEST_DATABASE_URL, REDIS = process.env.SCRY_TEST_REDIS_URL;
const fake = (n: number) => getAddressDecoder().decode(new Uint8Array(32).fill(n)) as string; // obviously fake: repeated bytes
const SIG = getBase58Decoder().decode(new Uint8Array(64).fill(7));
const AUTHORITY = fake(99);
const SIG2 = getBase58Decoder().decode(new Uint8Array(64).fill(9));
const SOL = 1_000_000_000n;
const wallet = (n: number) => fake(200 + n);

/** A scripted chain: counts calls, hands out distinct mints, can fail or stall. */
class FakeChain implements DrillChain {
  setups: { wallet: string; fund: boolean }[] = []; pulls: { pool: string; pct: number }[] = []; cleanups: { pool: string; mint: string }[] = [];
  reserve = 100n * SOL; delayMs = 0; failSetup = false; pullFailures = 0; cleanupFailures = 0; n = 0;
  lateMs = 0; lateError?: () => Error;
  hangSetups = 0; hangPools = new Set<string>(); hangCleanup = false; setupError?: () => Error;
  mintOf?: () => { mint: string; pool: string }; onPull?: (a: { pool: string; pct: number }) => Promise<string>;
  async setup(a: { wallet: string; fund: boolean }) {
    this.setups.push(a);
    if (this.lateMs) { await new Promise((r) => setTimeout(r, this.lateMs)); if (this.lateError) throw this.lateError(); }
    if (this.hangSetups > 0) { this.hangSetups--; return new Promise<never>(() => {}); }
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    if (this.setupError) throw this.setupError();
    if (this.failSetup) throw new Error('chain down');
    const ids = this.mintOf?.() ?? { mint: fake(10 + this.n), pool: fake(110 + this.n++) };
    return { ...ids, symbol: 'DRILL-fake', authority: AUTHORITY, fundedLamports: a.fund ? '50000000' : '0', fundingTx: a.fund ? SIG : null };
  }
  async pullLiquidity(a: { pool: string; pct: number }) {
    this.pulls.push(a);
    if (this.hangPools.has(a.pool)) return new Promise<string>(() => {});
    if (this.pullFailures > 0) { this.pullFailures--; throw new Error('rpc down'); }
    return this.onPull ? this.onPull(a) : SIG;
  }
  async cleanup(a: { pool: string; mint: string }) { this.cleanups.push(a); if (this.hangCleanup) return new Promise<void>(() => {}); if (this.cleanupFailures > 0) { this.cleanupFailures--; throw new Error('close failed'); } }
  async reserveLamports() { return this.reserve; }
}

describe.skipIf(!DB || !REDIS)('Rug Drill: setup, start, worker job, read (Postgres + Redis, fake chain)', () => {
  const jwt = generateKeyPairSync('ed25519').privateKey;
  const prefix = `t${randomUUID().slice(0, 8)}:`;
  const upKey = `${prefix}${DRILL_UP_KEY}`;
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase, redis: Redis, root: string, packs: DrillPack[];
  const warns: { o: object; m: string }[] = [], errors: { o: object; m: string }[] = [];
  const log = { warn: (o: object, m: string) => warns.push({ o, m }), error: (o: object, m: string) => errors.push({ o, m }) };
  let clock = Date.parse('2026-12-13T10:00:00Z');
  const now = () => new Date(clock);
  const apps: FastifyInstance[] = [];

  const bearer = async (w: string) => `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(w).setExpirationTime('5m').sign(jwt)}`;
  const build = (o: { packs?: DrillPack[]; waitMs?: number; key?: string; realNow?: boolean } = {}) => {
    const a = buildApp({
      pingDb: async () => 1, pingRedis: async () => 1, auth: { db, redis, jwtKey: jwt, domain: 'd', uri: 'u', prefix, sgtMints: async () => [] },
      drill: { packs: o.packs ?? packs, waitMs: o.waitMs ?? 3000, pollMs: 10, upKey: o.key ?? upKey, now: o.realNow ? undefined : now },
    });
    apps.push(a);
    return a;
  };
  let app: FastifyInstance;
  const call = async (a: FastifyInstance, method: 'GET' | 'POST', url: string, w: string, payload?: object) => a.inject({ method, url, headers: { authorization: await bearer(w) }, payload });
  const setup = (w: string, a = app) => call(a, 'POST', routes.drillSetup.path, w, { wallet: w });
  const start = (w: string, id: string, a = app) => call(a, 'POST', routes.drillStart.path.replace(':id', id), w);
  const read = (w: string, id: string, a = app) => call(a, 'GET', routes.drill.path.replace(':id', id), w);
  const jobFor = (chain: DrillChain, o: { packs?: DrillPack[]; at?: () => Date; tracked?: () => boolean; reread?: () => Promise<void>; limitsMs?: { setup?: number; pull?: number; cleanup?: number } } = {}) =>
    createDrillJob({ db, redis, chain, packs: o.packs ?? packs, setInsider: () => {}, tracked: o.tracked ?? (() => true), reread: o.reread, log, now: o.at ?? now, upKey, limitsMs: o.limitsMs });
  /** Runs the job in the background (like the leader's timer) while `fn` waits for the API. */
  async function withWorker<T>(job: () => Promise<void>, fn: () => Promise<T>): Promise<T> {
    const runs: Promise<void>[] = [];
    const t = setInterval(() => runs.push(job().catch(() => {})), 15);
    try { return await fn(); } finally { clearInterval(t); await Promise.all(runs); } // no pass is left running into the next step
  }
  /** Other tests leave running drills behind; a later pass with a moved clock would pull them. */
  const quiesce = () => db.update(drills).set({ status: 'done' }).where(sql`status in ('running', 'ready', 'requested')`);
  const rowsOf = (w: string) => db.select().from(drills).where(eq(drills.wallet, w));
  const backdate = (id: string, ms: number) => db.update(drills).set({ createdAt: new Date(clock - ms) }).where(eq(drills.id, id));
  const arm = async (w: string, mint: string, pool: string, over: Partial<typeof watches.$inferInsert> = {}) =>
    (await db.insert(watches).values({ wallet: w, mint, pool, dex: 'damm_v2', cluster: 'devnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED', protectedAmount: 1000n, ...over }).returning())[0]!;

  beforeAll(async () => {
    tdb = await createTestDb(DB!); db = drizzle(tdb.pg); redis = new Redis(REDIS!);
    root = mkdtempSync(join(tmpdir(), 'drilltest-'));
    writeTestPack(root, { slug: 'fake-rug', pct: 20, synthetic: true });
    packs = loadDrillPacks(root, { allowSynthetic: true, log });
    expect(packs).toHaveLength(1);
    app = build();
  });
  afterAll(async () => {
    for (const a of apps) await a.close();
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    await tdb.drop(); redis.disconnect(); rmSync(root, { recursive: true, force: true });
  });

  describe('POST /v1/drill/setup', () => {
    it('happy path: row requested, the worker pass makes it ready, the answer parses and carries the pack facts from the raw files', async () => {
      const chain = new FakeChain(), job = jobFor(chain), w = wallet(1);
      await job(); // marker
      const r = await withWorker(job, () => setup(w));
      expect(r.statusCode).toBe(200);
      const body = routes.drillSetup.response.parse(r.json());
      expect(body).toMatchObject({ symbol: 'DRILL-fake', fundedLamports: '50000000', fundingTx: SIG, pack: { id: 'fake-rug', title: 'Fake Coin $FAKE LP drain', sourceSymbol: 'FAKE', dex: 'pumpswap', incidentDate: new Date(REMOVAL_AT).toISOString() } });
      expect(chain.setups).toEqual([{ wallet: w, fund: true }]);
      const [row] = await rowsOf(w);
      expect(row).toMatchObject({ id: body.drillId, status: 'ready', drillMint: body.mint, drillPool: body.pool, packSlug: 'fake-rug' });
      expect(await redis.get(upKey)).not.toBeNull();
    });

    it('a foreign wallet in the body is 403 wallet_mismatch and creates nothing', async () => {
      const r = await call(app, 'POST', routes.drillSetup.path, wallet(2), { wallet: wallet(3) });
      expect(r.statusCode).toBe(403);
      expect(r.json()).toEqual({ error: { code: 'wallet_mismatch', message: expect.any(String) } });
      expect(await rowsOf(wallet(3))).toHaveLength(0);
    });

    it('limits: one setup per 10 minutes (429 with Retry-After), then 5 per 24 hours', async () => {
      const chain = new FakeChain(), job = jobFor(chain), w = wallet(4);
      await job();
      expect((await withWorker(job, () => setup(w))).statusCode).toBe(200);
      const again = await setup(w);
      expect(again.statusCode).toBe(429);
      expect(again.json().error.code).toBe('rate_limited');
      expect(Number(again.headers['retry-after'])).toBeGreaterThan(0);
      expect(Number(again.headers['retry-after'])).toBeLessThanOrEqual(600);
      // 4 more rows spread over the day: 5 in 24 h, none within 10 minutes
      for (let i = 1; i <= 4; i++) await db.insert(drills).values({ wallet: w, packSlug: 'fake-rug', status: 'ready', drillMint: fake(150 + i), drillPool: fake(160 + i), createdAt: new Date(clock - i * 3 * 3600_000) });
      await db.update(drills).set({ createdAt: new Date(clock - 11 * 60_000) }).where(eq(drills.wallet, w)).then(() => db.insert(drills).values({ wallet: w, packSlug: 'fake-rug', status: 'ready', drillMint: fake(170), drillPool: fake(171), createdAt: new Date(clock - 20 * 3600_000) }));
      const day = await setup(w);
      expect(day.statusCode).toBe(429);
      expect(Number(day.headers['retry-after'])).toBeGreaterThan(600);
      await db.delete(drills).where(eq(drills.wallet, w));
    });

    it('no usable pack: 503 at once and no row; no worker marker: 503 at once and no row', async () => {
      const w = wallet(5);
      await redis.set(upKey, 'x', 'EX', 30);
      const noPack = build({ packs: [] });
      const a = await setup(w, noPack);
      expect(a.statusCode).toBe(503);
      expect(a.json().error.code).toBe('drill_unavailable');
      await redis.del(upKey);
      const b = await setup(w);
      expect(b.statusCode).toBe(503);
      expect(await rowsOf(w)).toHaveLength(0);
    });

    it('the worker never answers: 503 within the wait, the row is failed, and a later worker pass does not set it up', async () => {
      const w = wallet(6), chain = new FakeChain(), job = jobFor(chain);
      await redis.set(upKey, 'x', 'EX', 30);
      const quick = build({ waitMs: 150 });
      const t0 = Date.now();
      const r = await setup(w, quick);
      expect(r.statusCode).toBe(503);
      expect(Date.now() - t0).toBeLessThan(2000);
      expect((await rowsOf(w))[0]).toMatchObject({ status: 'failed', drillMint: null });
      await job();
      expect(chain.setups).toHaveLength(0);
      expect((await rowsOf(w))[0]!.status).toBe('failed');
      // a failed row that never had a pool does not use up the limits
      await withWorker(job, async () => expect((await setup(w)).statusCode).toBe(200));
    });

    it('10 parallel setups of one wallet create one drill', async () => {
      const w = wallet(7), chain = new FakeChain(), job = jobFor(chain);
      await job();
      const rs = await withWorker(job, () => Promise.all(Array.from({ length: 10 }, () => setup(w))));
      expect(rs.map((r) => r.statusCode).sort()).toEqual([200, ...Array(9).fill(429)]);
      expect(await rowsOf(w)).toHaveLength(1);
      expect(chain.setups).toHaveLength(1);
    });

    it('two worker passes at once set a requested row up once', async () => {
      const w = wallet(8), chain = new FakeChain();
      chain.delayMs = 40;
      const [j1, j2] = [jobFor(chain), jobFor(chain)]; // two workers
      await db.insert(drills).values({ wallet: w, packSlug: 'fake-rug', status: 'requested', createdAt: now() });
      await Promise.all([j1(), j2(), j1()]);
      expect(chain.setups).toHaveLength(1);
      expect((await rowsOf(w))[0]!.status).toBe('ready');
    });

    it('the faucet drips once per wallet per 24 hours', async () => {
      const w = wallet(9), chain = new FakeChain(), job = jobFor(chain);
      await job();
      const first = await withWorker(job, () => setup(w));
      expect(first.json()).toMatchObject({ fundedLamports: '50000000', fundingTx: SIG });
      await backdate(first.json().drillId, 11 * 60_000);
      const second = await withWorker(job, () => setup(w));
      expect(second.statusCode).toBe(200);
      expect(second.json()).toMatchObject({ fundedLamports: '0', fundingTx: null });
      expect(chain.setups.map((s) => s.fund)).toEqual([true, false]);
    });

    it('a chain failure fails the row (503) and never leaves it requested; a reserve below one setup fails it with an error log', async () => {
      const chain = new FakeChain(), job = jobFor(chain);
      await job();
      chain.failSetup = true;
      expect((await withWorker(job, () => setup(wallet(10)))).statusCode).toBe(503);
      expect((await rowsOf(wallet(10)))[0]!.status).toBe('failed');
      chain.failSetup = false; chain.reserve = 2n * SOL; errors.length = 0;
      const before = chain.setups.length;
      expect((await withWorker(job, () => setup(wallet(11)))).statusCode).toBe(503);
      expect(chain.setups).toHaveLength(before);
      expect(errors.map((e) => e.m)).toContain('drill reserve below what one setup needs');
    });

    it('a reserve under 50 SOL warns once per 10 minutes', async () => {
      const chain = new FakeChain(), w = wallet(12);
      chain.reserve = 40n * SOL; warns.length = 0;
      let at = clock;
      const job = jobFor(chain, { at: () => new Date(at) });
      for (let i = 0; i < 3; i++) { await db.insert(drills).values({ wallet: w, packSlug: 'fake-rug', status: 'requested', createdAt: now() }); await job(); at += 60_000; }
      expect(warns.filter((x) => x.m === 'drill reserve below 50 SOL')).toHaveLength(1);
      at += 10 * 60_000;
      await db.insert(drills).values({ wallet: w, packSlug: 'fake-rug', status: 'requested', createdAt: now() }); await job();
      expect(warns.filter((x) => x.m === 'drill reserve below 50 SOL')).toHaveLength(2);
    });

    it('an account deleted while the row waits leaves no requested row for the worker', async () => {
      const w = wallet(13), chain = new FakeChain();
      await db.insert(drills).values({ wallet: w, packSlug: 'fake-rug', status: 'requested', createdAt: now() });
      const { deleteWallet } = await import('../auth/delete-me.js');
      await deleteWallet(db, w);
      await jobFor(chain)();
      expect(chain.setups).toHaveLength(0);
      expect(await rowsOf(w)).toHaveLength(0);
    });
  });

  describe('POST /v1/drill/:id/start and the worker pull', () => {
    const ready = async (w: string, chain = new FakeChain()) => {
      await quiesce();
      const job = jobFor(chain);
      await job();
      const r = await withWorker(job, () => setup(w));
      return { chain, job, id: r.json().drillId as string, mint: r.json().mint as string, pool: r.json().pool as string };
    };

    it('only the owner can start or read; not armed is 409 drill_not_armed; start moves ready to running and a repeat changes nothing', async () => {
      const w = wallet(20), d = await ready(w);
      expect((await start(wallet(21), d.id)).statusCode).toBe(404);
      expect((await read(wallet(21), d.id)).statusCode).toBe(404);
      expect((await start(w, randomUUID())).statusCode).toBe(404);
      expect((await start(w, 'not-a-uuid')).statusCode).toBe(404);
      const got = await read(w, d.id);
      expect(routes.drill.response.parse(got.json())).toMatchObject({ status: 'ready', startedAt: null, incidentId: null });
      const no = await start(w, d.id);
      expect(no.statusCode).toBe(409);
      expect(no.json().error.code).toBe('drill_not_armed');
      await arm(w, d.mint, d.pool, { cluster: 'mainnet' }); // wrong cluster does not count
      expect((await start(w, d.id)).statusCode).toBe(409);
      await arm(w, d.mint, d.pool);
      const s1 = routes.drillStart.response.parse((await start(w, d.id)).json());
      expect(s1).toMatchObject({ status: 'running', startedAt: now().toISOString(), executionTx: null, savedPer100Usd: null });
      expect(s1.timeline).toEqual([
        { t: 0, kind: 'start', text: { key: 'drill.start', params: {} } },
        { t: 12, kind: 'lp_removed', text: { key: 'drill.lp_removed', params: { pct: 20 } } },
      ]);
      clock += 5000;
      const s2 = routes.drillStart.response.parse((await start(w, d.id)).json());
      expect(s2.startedAt).toBe(s1.startedAt);
      clock -= 5000;
    });

    it('the pull happens at start + 12 s, exactly once across concurrent passes, with the pack share; the signature is stored', async () => {
      const w = wallet(22), d = await ready(w);
      await arm(w, d.mint, d.pool); await start(w, d.id);
      const [j2] = [jobFor(d.chain)];
      await Promise.all([d.job(), j2()]);
      expect(d.chain.pulls).toHaveLength(0); // 0 s after the start
      const t = clock; clock += 12_000;
      await Promise.all([d.job(), j2(), d.job(), j2()]);
      await d.job();
      clock = t;
      expect(d.chain.pulls).toEqual([{ pool: d.pool, pct: 20 }]);
      expect((await rowsOf(w))[0]!.result).toMatchObject({ pullState: 'done', pullTx: SIG, pullAttempts: 1 });
    });

    it('a failed pull is retried once, then the row is failed', async () => {
      const w = wallet(23), d = await ready(w);
      await arm(w, d.mint, d.pool); await start(w, d.id);
      d.chain.pullFailures = 5;
      const t = clock; clock += 13_000;
      await d.job(); await d.job(); await d.job();
      expect(d.chain.pulls).toHaveLength(2);
      expect((await rowsOf(w))[0]).toMatchObject({ status: 'failed' });
      expect(routes.drill.response.parse((await read(w, d.id)).json()).status).toBe('failed');
      // one failure then success: done after the retry
      const w2 = wallet(24), d2 = await ready(w2, d.chain);
      await arm(w2, d2.mint, d2.pool); await start(w2, d2.id);
      d.chain.pulls.length = 0; d.chain.pullFailures = 1; clock += 13_000;
      await d2.job(); await d2.job(); await d2.job();
      expect(d.chain.pulls).toHaveLength(2);
      expect((await rowsOf(w2))[0]).toMatchObject({ status: 'running', result: { pullState: 'done', pullAttempts: 2 } });
      clock = t;
    });

    it('nothing triggers: running, then failed 3 minutes after the start', async () => {
      const w = wallet(25), d = await ready(w);
      await arm(w, d.mint, d.pool); await start(w, d.id);
      const t = clock;
      expect(routes.drill.response.parse((await read(w, d.id)).json()).status).toBe('running');
      clock += 3 * 60_000 - 1;
      expect((await read(w, d.id)).json().status).toBe('running');
      clock += 1;
      expect(routes.drill.response.parse((await read(w, d.id)).json())).toMatchObject({ status: 'failed', incidentId: null, executionTx: null });
      clock = t;
    });

    it('cleanup: pools older than 24 h are closed once; a failure is retried at most 3 times', async () => {
      const chain = new FakeChain(), job = jobFor(chain);
      const mk = (n: number, ageH: number) => db.insert(drills).values({ wallet: wallet(30), packSlug: 'fake-rug', status: 'ready', drillMint: fake(n), drillPool: fake(n + 1), createdAt: new Date(clock - ageH * 3600_000) }).returning();
      const [old] = await mk(180, 25); await mk(182, 2);
      await job(); await job();
      expect(chain.cleanups).toEqual([{ pool: fake(181), mint: fake(180) }]);
      expect((await db.select().from(drills).where(eq(drills.id, old!.id)))[0]!.result).toMatchObject({ cleanupState: 'done' });
      const [bad] = await mk(184, 30);
      chain.cleanupFailures = 10; chain.cleanups.length = 0;
      for (let i = 0; i < 6; i++) await job();
      expect(chain.cleanups).toHaveLength(3);
      expect((await db.select().from(drills).where(eq(drills.id, bad!.id)))[0]!.result).toMatchObject({ cleanupState: 'failed', cleanupAttempts: 3 });
    });
  });

  describe('the whole path: setup, arm, start, pull at 12 s, real detector, pool feed and keeper', () => {
    const b64 = (u: Uint8Array) => getBase64Decoder().decode(u);
    const enc = getAddressEncoder();
    const vaultData = (mint: string, amount: bigint) => { const d = new Uint8Array(165); d.set(enc.encode(address(mint)), 0); new DataView(d.buffer).setBigUint64(64, amount, true); return d; };
    const cg = new CgClient({ apiKey: undefined, cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(1000) });
    const send = async () => {};

    /** A scenario on a fresh detector, feed and fake network; the fake chain's pull moves the vault the feed watches. */
    async function scenario(w: string, withKeeper: boolean) {
      await quiesce();
      const f = fakeRpc({ stageB: true });
      let base = 1_000_000n, quote = 1_000_000n, slot = 10;
      const feedRpc = {
        ...f.rpc,
        getMultipleAccounts: (addrs: string[]) => addrs[0] === VAULT_B
          ? { send: async () => ({ context: { slot: BigInt(slot) }, value: [{ data: [b64(vaultData(MINT, base)), 'base64'] }, { data: [b64(vaultData(WSOL, quote)), 'base64'] }] }) }
          : f.rpc.getMultipleAccounts(addrs as never),
        getTransaction: (s: string) => s === SIG ? { send: async () => ({ transaction: { message: { accountKeys: [AUTHORITY, VAULT_B, VAULT_A] } }, meta: { err: null } }) } : f.rpc.getTransaction(s as never),
      } as unknown as Rpc;
      const chain = new FakeChain();
      chain.mintOf = () => ({ mint: MINT, pool: POOL });
      const worker = composeWorker({ db, redis, cg, rpc: () => f.rpc, idl, signer: withKeeper ? await generateKeyPairSigner() : null, send, log: { warn: () => {} }, now: () => clock, keeperRetry: { sleep: async () => {} }, drill: { chain, packs, log, upKey, reread: async () => { const rows = await loadWatches(db); worker.detector.setWatches(rows); await feed.sync(rows); } } });
      // the feed does not wait for the detector: keep its promises so the test can
      const inflight: Promise<unknown>[] = [], orig = worker.detector.ingest.bind(worker.detector);
      worker.detector.ingest = ((e: never, rx?: number) => { const r = orig(e, rx); inflight.push(r); return r; }) as never;
      const settle = async () => { while (inflight.length) await Promise.all(inflight.splice(0)); await worker.detector.idle(); };
      const feed = new PoolFeed({ detector: worker.detector, hub: { sync: () => {} } as never, rpc: () => feedRpc, now: () => clock, solUsd: () => undefined, log: { warn: () => {} } });
      chain.onPull = async ({ pct }) => {
        clock += 500; // the transaction takes a moment
        base = (base * BigInt(100 - pct)) / 100n; quote = (quote * BigInt(100 - pct)) / 100n; slot++;
        const v = (b: bigint) => ({ data: [b64(vaultData(b === base ? MINT : WSOL, b)), 'base64'] });
        feed.onNotify('devnet', `l|${POOL}`, { context: { slot }, value: { signature: SIG, err: null, logs: ['Program log: Instruction: RemoveLiquidity'] } } as never, clock);
        feed.onNotify('devnet', `b|${POOL}`, { context: { slot }, value: v(base) } as never, clock);
        feed.onNotify('devnet', `q|${POOL}`, { context: { slot }, value: { data: [b64(vaultData(WSOL, quote)), 'base64'] } } as never, clock);
        return SIG;
      };
      await db.insert(installs).values({ installToken: `inst-${w}`, wallet: w });
      await db.insert(devices).values({ installToken: `inst-${w}`, fcmToken: `fcm-${w}` });
      const pass = worker.drillPass!;
      await pass();
      const r = await withWorker(pass, () => setup(w));
      const body = routes.drillSetup.response.parse(r.json());
      // the watch the trade route would create: auto, devnet, on the drill pool
      const guard = await guardPda(PROGRAM, address(OWNER), address(MINT));
      // armed as the trade route would; the detector and the feed learn of it only through the job's reread gate
      const watch = await arm(w, body.mint, body.pool, { guardPda: guard, stageB: true });
      return { f, worker, feed, chain, pass, body, watch, settle };
    }

    it('with the keeper: running, then the pull at 12 s makes an incident at level 3 flagged drill, the keeper executes, GET shows executed with the signature and the saved estimate', async () => {
      const w = wallet(40), t = clock;
      const s = await scenario(w, true);
      expect(rowsOfDrillFlag(await loadWatches(db), w)).toBe(true);
      const st = routes.drillStart.response.parse((await start(w, s.body.drillId)).json());
      expect(st.status).toBe('running');
      await s.pass(); // the authority is registered while the detector tracks the mint
      clock += 1000;
      expect(routes.drill.response.parse((await read(w, s.body.drillId)).json()).status).toBe('running');
      clock = t + 12_000;
      await s.pass(); // the pull: 20% of the vault, below the 30% a stranger needs; level 3 comes from the authority being the creator's own
      await s.settle();
      expect(s.chain.pulls).toEqual([{ pool: POOL, pct: 20 }]);
      const [inc] = await db.select().from(incidents).where(eq(incidents.watchId, s.watch.id));
      expect(inc).toMatchObject({ level: '3', signals: { drill: true } });
      expect(s.f.sends).toHaveLength(1);
      const done = routes.drill.response.parse((await read(w, s.body.drillId)).json());
      expect(done).toMatchObject({ status: 'executed', incidentId: inc!.id, executionTx: s.f.sends[0], savedPer100Usd: 60 });
      const [exec] = await db.select().from(executions).where(eq(executions.watchId, s.watch.id));
      expect(exec!.status).toBe('confirmed');
      // the result screen's two numbers: detected 0.5 s after the pull, executed after the keeper's stored latency
      const s1 = (ms: number) => Math.round(ms / 100) / 10;
      expect(done.timeline.slice(2)).toEqual([
        { t: 12.5, kind: 'detected', text: { key: 'drill.detected', params: { sec: 0.5 } } },
        { t: s1(12_500 + exec!.latencyMs!), kind: 'executed', text: { key: 'drill.executed', params: { sec: s1(exec!.latencyMs!) } } },
      ]);
      // the incident chart of a drill incident is the pack's candles on the drill clock
      const detail = routes.incident.response.parse((await call(app, 'GET', routes.incident.path.replace(':id', inc!.id), w)).json());
      expect(detail.chart.length).toBeGreaterThan(5);
      expect(detail.chart.length).toBeLessThanOrEqual(300);
      expect(detail.chart.map((p) => p[0])).toEqual([...detail.chart.map((p) => p[0])].sort((a, b) => a - b));
      expect(detail.chart.find((p) => p[0] < t + 12_000)![1]).toBe(1); // before the pull the pack price is 1, after it 0.4
      expect(detail.chart.at(-1)![1]).toBe(0.4);
      await db.update(watches).set({ status: 'CANCELLED' }).where(eq(watches.id, s.watch.id));
      s.feed.stop();
      clock = t;
    });

    it('without a keeper key the incident is triggered, not executed, and the drill fails 3 minutes after the start', async () => {
      const w = wallet(41), t = clock;
      const s = await scenario(w, false);
      await start(w, s.body.drillId);
      await s.pass();
      clock = t + 12_000;
      await s.pass();
      await s.settle();
      const mid = routes.drill.response.parse((await read(w, s.body.drillId)).json());
      expect(mid).toMatchObject({ status: 'triggered', executionTx: null, savedPer100Usd: null });
      expect(mid.timeline.map((e) => e.kind)).toEqual(['start', 'lp_removed', 'detected']); // no 'executed' before a confirmed exit
      expect(mid.incidentId).not.toBeNull();
      clock = t + 3 * 60_000;
      expect(routes.drill.response.parse((await read(w, s.body.drillId)).json()).status).toBe('failed');
      await db.update(watches).set({ status: 'CANCELLED' }).where(eq(watches.id, s.watch.id));
      s.feed.stop();
      clock = t;
    });

    it('the job pulls only when the pool feed holds the pool: a loaded watch is not enough', async () => {
      await quiesce();
      const chain = new FakeChain(); let holds = false;
      const worker = composeWorker({ db, redis, cg, rpc: () => fakeRpc().rpc, idl, signer: null, send, log: { warn: () => {} }, now: () => clock, drill: { chain, packs, log, upKey, feedHolds: () => holds } });
      const m = fake(80);
      await db.insert(drills).values({ wallet: wallet(68), packSlug: 'fake-rug', status: 'running', drillMint: m, drillPool: fake(81), startedAt: new Date(clock - 13_000), createdAt: now(), result: {} });
      worker.detector.setWatches([{ id: 'w', wallet: wallet(68), mint: m, pool: fake(81), cluster: 'devnet', dex: 'damm_v2', mode: 'auto', sensitivity: 'normal', status: 'ARMED', protectedAmount: 1n, symbol: null, drill: true }]);
      await worker.drillPass!();
      expect(chain.pulls).toHaveLength(0);
      holds = true;
      await worker.drillPass!();
      expect(chain.pulls).toHaveLength(1);
      await quiesce();
    });

    it('startJobs runs the drill job at once and writes the marker; without a chain it never does', async () => {
      const sets: string[] = [];
      const redisFake = { set: (async (k: string) => { sets.push(k); return 'OK'; }) as never };
      const mk = (drill?: { chain: DrillChain; packs: DrillPack[] }) => composeWorker({ db, redis: redisFake, cg, rpc: () => fakeRpc().rpc, idl, signer: null, send, log: { warn: () => {} }, drill });
      const off = mk(); off.startJobs(); await new Promise((r) => setTimeout(r, 30)); off.stopJobs();
      expect(sets).not.toContain(DRILL_UP_KEY);
      const on = mk({ chain: new FakeChain(), packs }); on.startJobs(); await new Promise((r) => setTimeout(r, 60)); on.stopJobs();
      expect(sets).toContain(DRILL_UP_KEY);
    });
  });

  describe('drill limits, pull timing and late results', () => {
    const readyRow = async (w: string, chain = new FakeChain(), o: { job?: ReturnType<typeof jobFor> } = {}) => {
      const job = o.job ?? jobFor(chain);
      await job();
      const r = await withWorker(job, () => setup(w));
      return { chain, job, id: r.json().drillId as string, mint: r.json().mint as string, pool: r.json().pool as string };
    };

    it('deleting the account keeps the limits and the drip (delete, then setup inside the gap is 429; later no second drip), and the cleanup still closes the pool', async () => {
      const { deleteWallet } = await import('../auth/delete-me.js');
      const w = wallet(50), chain = new FakeChain(), job = jobFor(chain);
      const d = await readyRow(w, chain, { job });
      await deleteWallet(db, w);
      expect(await rowsOf(w)).toHaveLength(0);
      const kept = await db.select().from(drills).where(eq(drills.id, d.id));
      expect(kept[0]!.wallet).toMatch(/^deleted:[0-9a-f]{64}$/);
      expect((await read(w, d.id)).statusCode).toBe(404); // invisible to every wallet
      expect((await setup(w)).statusCode).toBe(429);
      await backdate(d.id, 11 * 60_000);
      const again = await withWorker(job, () => setup(w));
      expect(again.json()).toMatchObject({ fundedLamports: '0', fundingTx: null });
      // 25 h later the pool of the deleted account's drill is closed
      await backdate(d.id, 25 * 3600_000);
      await job();
      expect(chain.cleanups).toContainEqual({ pool: d.pool, mint: d.mint });
    });

    it('a setup that never resolves fails after its limit and the next setup is served; a hung pull does not stop another drill; a hung cleanup does not delay a pull', async () => {
      const chain = new FakeChain(), job = jobFor(chain, { limitsMs: { setup: 80, pull: 80, cleanup: 400 } });
      await job();
      chain.hangSetups = 1;
      const w1 = wallet(51);
      const [id1] = await db.insert(drills).values({ wallet: w1, packSlug: 'fake-rug', status: 'requested', createdAt: now() }).returning({ id: drills.id });
      await job();
      expect((await db.select().from(drills).where(eq(drills.id, id1!.id)))[0]).toMatchObject({ status: 'failed' });
      const w2 = wallet(52);
      await db.insert(drills).values({ wallet: w2, packSlug: 'fake-rug', status: 'requested', createdAt: now() });
      await job();
      expect((await rowsOf(w2))[0]!.status).toBe('ready');
      // two running drills: the pull of the first hangs, the second is pulled anyway
      await quiesce();
      const mk = async (w: string, n: number) => (await db.insert(drills).values({ wallet: w, packSlug: 'fake-rug', status: 'running', drillMint: fake(n), drillPool: fake(n + 1), startedAt: new Date(clock - 13_000), createdAt: now(), result: {} }).returning())[0]!;
      const a = await mk(wallet(53), 190), b = await mk(wallet(54), 192);
      chain.hangPools.add(a.drillPool!);
      await job();
      expect(chain.pulls.map((x) => x.pool).sort()).toEqual([a.drillPool, b.drillPool].sort());
      expect((await db.select().from(drills).where(eq(drills.id, b.id)))[0]!.result).toMatchObject({ pullState: 'done' });
      // a timed out pull is not retried and the row stays running, so a confirmed execution still shows through GET
      const ra = (await db.select().from(drills).where(eq(drills.id, a.id)))[0]!;
      expect(ra).toMatchObject({ status: 'running', result: { pullState: 'timeout', pullAttempts: 1 } }); // stays running: the exit may still land
      expect(routes.drill.response.parse((await read(wallet(53), a.id)).json()).status).toBe('running');
      await job();
      expect(chain.pulls.filter((x) => x.pool === a.drillPool)).toHaveLength(1);
      const wa = await arm(wallet(53), a.drillMint!, a.drillPool!);
      const [inc] = await db.insert(incidents).values({ watchId: wa.id, level: '3', signals: { codes: ['S1'], symbol: null, drill: true }, headline: {}, callStatus: 'pending', startedAt: new Date(clock - 10_000) }).returning();
      const [ex] = await db.insert(executions).values({ watchId: wa.id, incidentId: inc!.id, stage: 'A', signature: SIG, status: 'confirmed' }).returning();
      await db.update(incidents).set({ executionId: ex!.id }).where(eq(incidents.id, inc!.id));
      expect(routes.drill.response.parse((await read(wallet(53), a.id)).json())).toMatchObject({ status: 'executed', executionTx: SIG });
      await db.update(watches).set({ status: 'CANCELLED' }).where(eq(watches.id, wa.id));
      // a hung cleanup (limit 400 ms) does not hold back a due pull of the same pass
      await quiesce();
      const c = await mk(wallet(55), 194);
      await db.insert(drills).values({ wallet: wallet(56), packSlug: 'fake-rug', status: 'ready', drillMint: fake(196), drillPool: fake(197), createdAt: new Date(clock - 25 * 3600_000) });
      chain.hangCleanup = true; chain.pulls.length = 0;
      const pass = job();
      await new Promise((r) => setTimeout(r, 150));
      expect(chain.pulls).toEqual([{ pool: c.drillPool, pct: 20 }]);
      expect((await db.select().from(drills).where(eq(drills.id, c.id)))[0]!.result).toMatchObject({ pullState: 'done' });
      await pass;
    });

    it('a due drill is pulled only once the detector tracks its mint; the job asks for one reread per pass; the real pull moment is stored and shown', async () => {
      const w = wallet(57), chain = new FakeChain();
      let tracked = false, rereads = 0;
      const job = jobFor(chain, { tracked: () => tracked, reread: async () => { rereads++; } });
      const d = await readyRow(w, chain, { job });
      await arm(w, d.mint, d.pool); await start(w, d.id);
      const t = clock; clock += 14_000;
      await job(); await job();
      expect(chain.pulls).toHaveLength(0);
      expect(rereads).toBe(2); // once per pass
      tracked = true;
      await job();
      expect(chain.pulls).toHaveLength(1);
      const body = routes.drill.response.parse((await read(w, d.id)).json());
      expect(body.timeline[1]).toMatchObject({ kind: 'lp_removed', t: 14 }); // the real offset, not the schedule's 12 s
      expect((await rowsOf(w))[0]!.result).toMatchObject({ pulledAt: new Date(t + 14_000).toISOString() });
      clock = t;
    });

    it('a chain that fails after spending is stopped by the 60 s gap and the daily cap, and the drip is asked once', async () => {
      const w = wallet(58), chain = new FakeChain(), job = jobFor(chain), t = clock;
      await job();
      chain.setupError = () => Object.assign(new Error('second transaction ambiguous'), { mint: fake(60), pool: fake(61), stage: 'pool' });
      expect((await withWorker(job, () => setup(w))).statusCode).toBe(503);
      const failed = (await rowsOf(w))[0]!;
      expect(failed).toMatchObject({ status: 'failed', drillMint: fake(60), drillPool: fake(61), result: { chainCalled: true, fundAttempted: true } });
      const early = await setup(w);
      expect(early.statusCode).toBe(429);
      expect(Number(early.headers['retry-after'])).toBeLessThanOrEqual(60);
      let ok = 0;
      for (let i = 0; i < 8; i++) {
        clock += 61_000;
        if ((await withWorker(job, () => setup(w))).statusCode === 503) ok++;
      }
      expect(ok).toBe(4); // five counted rows in all, then the daily cap
      expect(chain.setups).toHaveLength(5);
      expect(chain.setups.map((x) => x.fund)).toEqual([true, false, false, false, false]); // possibly dripped: no second drip
      const capped = await setup(w);
      expect(capped.statusCode).toBe(429);
      expect(Number(capped.headers['retry-after'])).toBeGreaterThan(3600); // the later of the gap and the cap
      // stage 'token': nothing sent, nothing stored, the drip is still open
      const w2 = wallet(59);
      chain.setupError = () => Object.assign(new Error('token tx failed'), { mint: fake(62), stage: 'token' });
      clock = t;
      expect((await withWorker(job, () => setup(w2))).statusCode).toBe(503);
      expect((await rowsOf(w2))[0]).toMatchObject({ status: 'failed', drillMint: null, drillPool: null });
      chain.setupError = undefined; clock += 61_000;
      expect((await withWorker(job, () => setup(w2))).json()).toMatchObject({ fundedLamports: '50000000' });
      clock = t;
    });

    it("stage 'balance' on time: nothing was sent, so nothing is stored even if the error carries a mint or a pool", async () => {
      const w = wallet(69), chain = new FakeChain(), job = jobFor(chain);
      await job();
      chain.setupError = () => Object.assign(new Error('authority short of SOL'), { mint: fake(63), pool: fake(64), stage: 'balance' });
      expect((await withWorker(job, () => setup(w))).statusCode).toBe(503);
      expect((await rowsOf(w))[0]).toMatchObject({ status: 'failed', drillMint: null, drillPool: null });
      expect((await rowsOf(w))[0]!.result).not.toMatchObject({ fundAttempted: true });
    });

    it('a requested row older than the API wait fails without a chain call and does not count', async () => {
      const w = wallet(60), chain = new FakeChain(), job = jobFor(chain);
      const [r] = await db.insert(drills).values({ wallet: w, packSlug: 'fake-rug', status: 'requested', createdAt: new Date(clock - 50_000) }).returning();
      await job();
      expect(chain.setups).toHaveLength(0);
      expect((await db.select().from(drills).where(eq(drills.id, r!.id)))[0]!.status).toBe('failed');
      await withWorker(job, async () => expect((await setup(w)).statusCode).toBe(200));
    });

    it('the detection latency is real time: 2 s of latency still gives the zero-latency figure, 15 s moves past the drop', async () => {
      const w = wallet(61), d = await readyRow(w);
      const wt = await arm(w, d.mint, d.pool);
      const t = clock;
      await db.update(drills).set({ status: 'running', startedAt: new Date(t), result: sql`result || ${JSON.stringify({ pulledAt: new Date(t + 12_000).toISOString() })}::jsonb` }).where(eq(drills.id, d.id));
      const at = async (latencyMs: number) => {
        await db.delete(executions).where(eq(executions.watchId, wt.id)); await db.delete(incidents).where(eq(incidents.watchId, wt.id));
        const [inc] = await db.insert(incidents).values({ watchId: wt.id, level: '3', signals: { codes: ['S1'], symbol: null, drill: true }, headline: {}, callStatus: 'pending', startedAt: new Date(t + 12_000 + latencyMs) }).returning();
        const [ex] = await db.insert(executions).values({ watchId: wt.id, incidentId: inc!.id, stage: 'A', signature: getBase58Decoder().decode(new Uint8Array(64).fill(20 + (latencyMs % 50))), status: 'confirmed' }).returning();
        await db.update(incidents).set({ executionId: ex!.id }).where(eq(incidents.id, inc!.id));
        const res = await read(w, d.id);
        if (res.statusCode !== 200) throw new Error(res.body);
        return routes.drill.response.parse(res.json()).savedPer100Usd;
      };
      expect(await at(0)).toBe(60);
      expect(await at(2000)).toBe(60);
      expect(await at(15_000)).toBe(0);
      await db.update(watches).set({ status: 'CANCELLED' }).where(eq(watches.id, wt.id));
      await quiesce();
    });

    it('a pack that drained 100% pulls 80%, while the app is told the real share', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'drillfull-'));
      try {
        writeTestPack(dir, { slug: 'full', pct: 100, synthetic: true });
        const full = loadDrillPacks(dir, { allowSynthetic: true, log });
        expect(full[0]!.pct).toBe(100);
        const chain = new FakeChain(), w = wallet(62), job = jobFor(chain, { packs: full });
        await db.insert(drills).values({ wallet: w, packSlug: 'full', status: 'running', drillMint: fake(70), drillPool: fake(71), startedAt: new Date(clock - 13_000), createdAt: now(), result: {} });
        await job();
        expect(chain.pulls).toEqual([{ pool: fake(71), pct: 80 }]);
        await quiesce();
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });
    it('late setup: a result after the limit is stored on the failed row (cleanup closes the pool, no second drip); a late token-stage error stores nothing', async () => {
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const chain = new FakeChain(), job = jobFor(chain, { limitsMs: { setup: 40 } });
      const requestAndLose = async (w: string) => {
        const [r] = await db.insert(drills).values({ wallet: w, packSlug: 'fake-rug', status: 'requested', createdAt: now() }).returning({ id: drills.id });
        await job();
        expect((await db.select().from(drills).where(eq(drills.id, r!.id)))[0]).toMatchObject({ status: 'failed', drillPool: null }); // the limit hit first
        await sleep(200);
        return (await db.select().from(drills).where(eq(drills.id, r!.id)))[0]!;
      };
      // a success after the limit
      chain.lateMs = 120;
      const w1 = wallet(63);
      const ok = await requestAndLose(w1);
      expect(ok).toMatchObject({ status: 'failed', drillMint: fake(10 + chain.n - 1), result: { chainCalled: true, fundAttempted: true } });
      expect(ok.drillPool).not.toBeNull();
      await backdate(ok.id, 25 * 3600_000);
      await job();
      expect(chain.cleanups).toContainEqual({ pool: ok.drillPool, mint: ok.drillMint });
      // the retry after a late-funded attempt does not ask for the drip again
      chain.lateMs = 0;
      await db.update(drills).set({ createdAt: new Date(clock - 3600_000) }).where(eq(drills.id, ok.id));
      await db.insert(drills).values({ wallet: w1, packSlug: 'fake-rug', status: 'requested', createdAt: now() });
      await job();
      expect(chain.setups.at(-1)).toEqual({ wallet: w1, fund: false });
      // a late error with stage 'pool' keeps mint and pool
      chain.lateMs = 120;
      chain.lateError = () => Object.assign(new Error('ambiguous'), { mint: fake(120), pool: fake(121), stage: 'pool' });
      expect(await requestAndLose(wallet(64))).toMatchObject({ status: 'failed', drillMint: fake(120), drillPool: fake(121), result: { fundAttempted: true } });
      // a late error with stage 'token' stores nothing
      chain.lateError = () => Object.assign(new Error('token tx'), { mint: fake(122), stage: 'token' });
      expect(await requestAndLose(wallet(65))).toMatchObject({ status: 'failed', drillMint: null, drillPool: null });
    });

    it('a pull that times out leaves the row running and is not sent again: a late execution shows as executed, with nothing the 3 minute rule fails it', async () => {
      const chain = new FakeChain(), job = jobFor(chain, { limitsMs: { pull: 40 } });
      await quiesce();
      const mk = async (w: string, n: number) => (await db.insert(drills).values({ wallet: w, packSlug: 'fake-rug', status: 'running', drillMint: fake(n), drillPool: fake(n + 1), startedAt: new Date(clock - 13_000), createdAt: now(), result: {} }).returning())[0]!;
      const a = await mk(wallet(66), 200), b = await mk(wallet(67), 202);
      chain.hangPools.add(a.drillPool!); chain.hangPools.add(b.drillPool!);
      const t = clock;
      await job(); await job(); await job();
      expect(chain.pulls).toHaveLength(2); // one per drill
      for (const [r, w] of [[a, wallet(66)], [b, wallet(67)]] as const) {
        expect((await db.select().from(drills).where(eq(drills.id, r.id)))[0]).toMatchObject({ status: 'running', result: { pullState: 'timeout' } });
        expect(routes.drill.response.parse((await read(w, r.id)).json()).status).toBe('running');
      }
      const wa = await arm(wallet(66), a.drillMint!, a.drillPool!);
      const [inc] = await db.insert(incidents).values({ watchId: wa.id, level: '3', signals: { codes: ['S1'], symbol: null, drill: true }, headline: {}, callStatus: 'pending', startedAt: new Date(clock) }).returning();
      const [ex] = await db.insert(executions).values({ watchId: wa.id, incidentId: inc!.id, stage: 'A', signature: SIG2, status: 'confirmed' }).returning();
      await db.update(incidents).set({ executionId: ex!.id }).where(eq(incidents.id, inc!.id));
      expect(routes.drill.response.parse((await read(wallet(66), a.id)).json())).toMatchObject({ status: 'executed', executionTx: SIG2 });
      clock = t + 3 * 60_000;
      expect(routes.drill.response.parse((await read(wallet(67), b.id)).json()).status).toBe('failed');
      expect(chain.pulls).toHaveLength(2);
      await db.update(watches).set({ status: 'CANCELLED' }).where(eq(watches.id, wa.id));
      clock = t;
      await quiesce();
    });
  });

  it('savedPer100: nearest candle at or before each moment, clamped, null without candles', () => {
    const p = { candles: [{ at: 0, usd: 2 }, { at: 100_000, usd: 1 }, { at: 400_000, usd: 4 }] } as DrillPack;
    expect(savedPer100(p, 0)).toBe(50); // 2 at the trigger, the candle at 100 s (1) is the last one at or before +300 s
    expect(savedPer100({ candles: [{ at: 0, usd: 2 }, { at: 100_000, usd: 1 }, { at: 350_000, usd: 1 }] } as DrillPack, 50_000)).toBe(50);
    expect(savedPer100({ candles: [{ at: 0, usd: 1 }, { at: 300_000, usd: 3 }] } as DrillPack, 0)).toBe(0); // price rose: clamped
    expect(savedPer100({ candles: [{ at: 10, usd: 1 }] } as DrillPack, 0)).toBeNull();
    expect(savedPer100({ candles: [] } as unknown as DrillPack, 0)).toBeNull();
    expect(savedPer100({ candles: [{ at: 0, usd: 2 }, { at: 100_000, usd: 1 }] } as DrillPack, 100_000)).toBeNull(); // +300 s is beyond the last candle: no price
  });
});

const rowsOfDrillFlag = (rows: Awaited<ReturnType<typeof loadWatches>>, w: string) => rows.find((r) => r.wallet === w)?.drill;
