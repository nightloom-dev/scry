// X-Ray + Crowd Radar (SPEC 5.5.3 R19, 9.2): the radar field, R19, creator/insider exclusion, view recording, personal, news/insights.
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { SignJWT } from 'jose';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import type { AuthDeps } from '../auth/index.js';
import { CgClient, CreditGovernor, type CgCache, type CgFetch } from '../cg/client.js';
import type { RadarReader } from './crowd.js';
import { insiderSets, sgtClaims, votes, xrayViews } from '../db/schema.js';
import { UNWEIGHTED_PREFIX } from '../radar/config.js';
import { createTestDb } from '../testdb.js';
import { topCalls, DEV, MINT, NOW, TOKEN, WALLET, addr, ago, fake, healthy, infoDoc, insiderRow, memRwa, splMint, withOver, type Table, memRedis } from './testkit.js';
import { createViewRecorder, type ViewRecorder } from './views.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const SGT_A = 'GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te', SGT_B = 'Cb5WLA8BdUNvXxML7cFzWvWnSFFC9pc6x3xyTZxmyRHH';
const W_A = addr(0), W_B = addr(1), W_NONE = addr(2);
let cache: CgCache = { get: async () => null, set: async () => {} };
const memCache = (): CgCache => { const m = new Map<string, string>(); return { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } }; };
const re = (s: string) => new RegExp(s);
const voter = (i: number) => `V${String(i).padStart(2, '0')}${'1'.repeat(40)}`; // vote wallets: only the column value matters here

describe.skipIf(!DB)('X-Ray Crowd Radar (Postgres)', () => {
  const jwt = generateKeyPairSync('ed25519').privateKey;
  let sgtCalls = 0;
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase, app: FastifyInstance, urls: string[];
  const bearer = async (wallet: string) => `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(wallet).setExpirationTime('5m').sign(jwt)}`;

  const build = (table: Table, deepBudgetMs?: number, o: { radar?: RadarReader; budgetMs?: number; delayMs?: number } = {}) => {
    const f = fake(table);
    urls = f.urls;
    cache = memCache(); // every build starts with an empty cache
    const fetch: CgFetch = o.delayMs ? async (u, init) => { await new Promise((r) => setTimeout(r, o.delayMs)); return f.fetch(u, init); } : f.fetch;
    const cg = new CgClient({ apiKey: 'k', cache, governor: new CreditGovernor(100_000), fetch, sleep: async () => {}, now: () => NOW });
    const auth = { installExists: async (t: string) => t === TOKEN, jwtKey: jwt, db, redis: memRedis() as unknown as Redis, domain: 'd', uri: 'u', prefix: `t${randomBytes(3).toString('hex')}:`, sgtMints: async () => { sgtCalls++; return []; } } as unknown as AuthDeps;
    app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth, cg, xray: { now: () => NOW, mintAccount: splMint, rwa: memRwa([]), deepBudgetMs, budgetMs: o.budgetMs, radar: o.radar, onViews: (v) => recorders.push(v) } });
    return app;
  };
  const get = async (url: string, headers: Record<string, string> = {}) => {
    const r = await app.inject({ method: 'GET', url, headers: { 'x-install-token': TOKEN, ...headers } });
    return { status: r.statusCode, body: r.json() as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const fast = (h?: Record<string, string>) => get(`/v1/xray/token/${MINT}`, h);
  const deep = (qs = '', h?: Record<string, string>) => get(`/v1/xray/token/${MINT}/deep${qs}`, h);
  const recorders: ViewRecorder[] = []; // every app built so far: a write started by an earlier test must not land after the cleanup
  const settle = async () => { await new Promise((r) => setImmediate(r)); await Promise.all(recorders.map((v) => v.idle())); };
  const castVotes = async (n: number, label: string, key = (i: number) => `K${i}${'2'.repeat(40)}`, wallet = voter, from = 0) => {
    await db.insert(votes).values(Array.from({ length: n }, (_, i) => ({ sgtMint: key(from + i), mint: MINT, label, wallet: wallet(from + i) })));
  };
  const rules = (b: Record<string, any>) => (b.verdict.facts as Array<{ rule: string }>).map((f) => f.rule); // eslint-disable-line @typescript-eslint/no-explicit-any

  beforeAll(async () => {
    tdb = await createTestDb(DB!, { max: 8 });
    db = drizzle(tdb.pg);
    await db.insert(sgtClaims).values([{ sgtMint: SGT_A, wallet: W_A }, { sgtMint: SGT_B, wallet: W_B }]);
  });
  afterAll(async () => { await app?.close(); await tdb.drop(); });
  beforeEach(async () => {
    cache = memCache();
    await settle();
    await tdb.pg`delete from votes`; await tdb.pg`delete from xray_views`; await tdb.pg`delete from insider_sets`;
    build(healthy());
  });

  it('R19: 7 of 10 SGT votes danger fires (warn, -10), 6 of 10 does not; the answer carries the radar field', async () => {
    await castVotes(7, 'danger'); await castVotes(3, 'safe', undefined, undefined, 7);
    const hit = await fast();
    expect(hit.status).toBe(200);
    expect(hit.body.radar).toMatchObject({ mint: MINT, votes: { danger: 7, clone: 0, safe: 3 } });
    expect(hit.body.verdict.facts.find((f: { rule: string }) => f.rule === 'R19')).toMatchObject({ severity: 'warn', group: 'crowd', title: { key: 'fact.crowd_danger', params: { danger: 7, total: 10, pct: 70 } } });
    expect([hit.body.verdict.score, hit.body.verdict.level]).toEqual([90, 'CAUTION']);
    expect(rules((await deep()).body)).toContain('R19'); // the deep path goes through the same builder
    await tdb.pg`update votes set label = 'safe' where sgt_mint = ${'K0' + '2'.repeat(40)}`;
    expect(rules((await fast()).body)).not.toContain('R19'); // 6 of 10
    await tdb.pg`delete from votes where label = 'safe'`;
    expect(rules((await fast()).body)).not.toContain('R19'); // 6 of 6 danger, but below the minimum number of votes
  });

  it('R19: unweighted votes never raise it, however many', async () => {
    await castVotes(40, 'danger', (i) => `${UNWEIGHTED_PREFIX}${voter(i)}`);
    const r = await fast();
    expect(rules(r.body)).not.toContain('R19');
    expect(r.body.radar.votes).toEqual({ danger: 0, clone: 0, safe: 0 });
    expect(r.body.verdict.partial).toBe(false);
  });

  it('SPEC 9.2: votes of the insider set (as the worker writes it: object + meta.creator) are excluded; with no set nobody is; nothing is fetched', async () => {
    await castVotes(10, 'danger', undefined, voter); // voter(0) .. voter(9)
    expect((await fast()).body.radar.votes.danger).toBe(10); // no set: nobody is excluded (the creator is cut off at vote time)
    const before = urls.length;
    build(healthy());
    await db.insert(insiderSets).values(insiderRow(MINT, voter(0), [voter(1), voter(2)]));
    const r = await fast();
    expect(r.body.radar.votes.danger).toBe(7); // creator (dev role and meta) and two holders are out
    expect(rules(r.body)).not.toContain('R19'); // 7 votes left: under the minimum
    expect(urls).toHaveLength(before); // the same two fast-path documents, nothing more: the set came from the database
    const direct = await app.inject({ method: 'GET', url: `/v1/radar/token/${MINT}`, headers: { 'x-install-token': TOKEN } });
    expect(direct.json().votes.danger).toBe(7); // the same numbers on a cold cache
    // meta.creator alone (an older row whose addresses lack the dev role) excludes too
    await db.update(insiderSets).set({ addresses: {}, meta: { creator: voter(5) } });
    expect((await fast()).body.radar.votes.danger).toBe(9);
  });

  it('fast path: the radar read needs nothing from CoinGecko: a hanging market still gives radar and R19', async () => {
    await castVotes(10, 'danger');
    build(withOver([[re('top_pools'), 'hang']]), undefined, { budgetMs: 400 });
    const r = await fast();
    expect(r.body.radar).toMatchObject({ votes: { danger: 10 } });
    expect(rules(r.body)).toContain('R19');
    expect(r.body.radar).not.toBeNull();
  });

  it('views: one viewer repeating a view adds one row; SGT, unweighted wallet and install-only keys; deep and fast share the row', async () => {
    const a = { authorization: await bearer(W_A) };
    for (let i = 0; i < 4; i++) await fast(a);
    await deep('', a);
    await settle();
    let rows = await db.select().from(xrayViews);
    expect(rows.map((r) => r.sgtMint)).toEqual([SGT_A]);
    expect((await fast(a)).body.radar).toMatchObject({ checks1h: 1, checks24h: 1, sgtCheckers24h: 1 }); // a refresh does not inflate
    await fast({ authorization: await bearer(W_B) });
    await fast({ authorization: await bearer(W_NONE) });
    await fast(); // install token only
    await settle();
    rows = await db.select().from(xrayViews);
    expect(rows.map((r) => r.sgtMint).sort()).toEqual([SGT_A, SGT_B, `${UNWEIGHTED_PREFIX}${W_NONE}`, `${UNWEIGHTED_PREFIX}install:${createHash('sha256').update(TOKEN).digest('hex').slice(0, 32)}`].sort());
    expect((await fast()).body.radar).toMatchObject({ checks1h: 2, checks24h: 2, sgtCheckers24h: 2 }); // only the two real SGTs are public
    expect(JSON.stringify(rows)).not.toContain(TOKEN); // the install token itself is never stored
  });

  it('views: a view never calls RPC: a stale SGT claim means the unweighted key', async () => {
    await tdb.pg`update sgt_claims set verified_at = now() - interval '2 days' where wallet = ${W_B}`;
    sgtCalls = 0;
    expect((await fast({ authorization: await bearer(W_B) })).status).toBe(200);
    await settle();
    expect(sgtCalls).toBe(0);
    expect((await db.select().from(xrayViews)).map((r) => r.sgtMint)).toEqual([`${UNWEIGHTED_PREFIX}${W_B}`]);
    await tdb.pg`update sgt_claims set verified_at = now() where wallet = ${W_B}`;
  });

  it('views: at most MAX_PENDING_VIEWS unfinished writes with a hanging database; every answer still returns', async () => {
    const rec = createViewRecorder({ db: { select: () => ({ from: () => ({ where: () => ({ orderBy: () => ({ limit: () => new Promise(() => {}) }) }) }) }) } as never, wallet: async () => W_A }, 50);
    const req = { headers: {}, log: { warn: () => {}, debug: () => {} } } as never;
    for (let i = 0; i < 200; i++) rec.record(req, MINT);
    expect(rec.size()).toBe(50);
  });

  it('views: a failing write never fails or delays the answer', async () => {
    const warned: unknown[] = [];
    const rec = createViewRecorder({ db: { insert: () => { throw new Error('db down'); } } as never, wallet: async () => null });
    const req = { headers: { 'x-install-token': 't' }, log: { warn: (...a: unknown[]) => warned.push(a) } } as never;
    expect(rec.record(req, MINT)).toBeUndefined(); // returns at once
    await rec.idle();
    expect(warned).toHaveLength(1);
  });

  it('fast path: only info, market and the top_traders prefetch (with a coin id, a wallet query and the radar wired), personal stays null', async () => {
    build(withOver([[re('/info'), infoDoc({ coingecko_coin_id: 'giga' })]]));
    const r = await fast();
    expect(urls).toHaveLength(3);
    expect(topCalls(urls)).toHaveLength(1);
    build(withOver([[re('/info'), infoDoc({ coingecko_coin_id: 'giga' })]]));
    const r2 = await get(`/v1/xray/token/${MINT}?wallet=${WALLET}`, { authorization: await bearer(WALLET) });
    expect([r.status, r2.status]).toEqual([200, 200]);
    expect(urls).toHaveLength(3); // info + market + the top_traders prefetch; no news, insights or wallet call
    expect(topCalls(urls)).toHaveLength(1);
    expect(urls.every((u) => !/news|insights|wallets/.test(u))).toBe(true);
    expect(r2.body.personal).toBeNull();
  });

  const news = { data: [{ title: 'Giga lists on an exchange', url: 'https://example.com/a', source_name: 'Wire', posted_at: ago(7200), description: 'x' }, { title: 'older', url: 'https://example.com/b', source_name: 'Wire', posted_at: ago(90_000) }] };
  const insights = { data: [{ title: 'Holder growth', url: 'javascript:alert(1)', source_name: 'CG', posted_at: ago(600) }] };

  it('deep: news and insights become info facts (ago in whole seconds, https links only); a failing call leaves the verdict intact', async () => {
    build(withOver([[re('/info'), infoDoc({ coingecko_coin_id: 'giga' })], [re('/news'), news], [re('/insights'), insights]]));
    const ok = await deep();
    const n = ok.body.verdict.facts.find((f: { rule: string }) => f.rule === 'N01');
    expect(n).toMatchObject({ severity: 'info', title: { key: 'fact.news', params: { title: 'Giga lists on an exchange', source: 'Wire', ago: 7200 } }, detail: { params: { url: 'https://example.com/a' } } });
    const i = ok.body.verdict.facts.find((f: { rule: string }) => f.rule === 'N02');
    expect(i.title.params).toEqual({ title: 'Holder growth', source: 'CG', ago: 600 });
    expect(i.detail).toBeUndefined(); // not an https link
    expect(urls.filter((u) => /\/news|\/insights/.test(u))).toHaveLength(2);

    build(withOver([[re('/info'), infoDoc({ coingecko_coin_id: 'giga' })], [re('/news'), 500], [re('/insights'), 500]]));
    const bad = await deep();
    const plain = (build(healthy()), await deep());
    expect(bad.status).toBe(200);
    expect(bad.body.verdict.partial).toBe(false);
    expect(rules(bad.body)).not.toContain('N01');
    expect([bad.body.verdict.level, bad.body.verdict.score, bad.body.verdict.facts.length]).toEqual([plain.body.verdict.level, plain.body.verdict.score, plain.body.verdict.facts.length]);
    expect(urls.some((u) => /news|insights/.test(u))).toBe(false); // no coin id, no call
    build(withOver([[re('/info'), infoDoc({ coingecko_coin_id: 'giga' })], [re('/news'), 'hang']]), 1500); // a hung news call is cut by the deadline like any source
    const slow = await deep();
    expect([slow.status, slow.body.verdict.partial, rules(slow.body).includes('N01')]).toEqual([200, false, false]);
  });

  it('deep: personal only for the connected wallet (valid JWT whose wallet equals ?wallet=); otherwise null and no wallet call', async () => {
    const bal = { data: [{ attributes: { token_address: MINT, symbol: 'GIGA', balance: '1500', value_usd: '300' } }, { attributes: { token_address: addr(4), symbol: 'USDC', balance: '50', value_usd: '50' } }] };
    const pnl = { data: { attributes: { token_stats: [{ token_address: MINT, average_buy_price_usd: '0.1', realized_pnl_usd: '20', unrealized_pnl_usd: '-5' }] } } };
    const walletCalls = () => urls.filter((u) => u.includes(`/wallets/${W_A}`)).length; // the creator's own pnl call is not the personal one
    const me = { authorization: await bearer(W_A) };
    build(withOver([[re('/wallets/.+/balances'), bal], [re('/wallets/.+/pnl'), pnl]]));
    const nojwt = await deep(`?wallet=${W_A}`);
    expect([nojwt.status, nojwt.body.personal, walletCalls()]).toEqual([200, null, 0]);
    const other = await deep(`?wallet=${W_A}`, { authorization: await bearer(W_B) });
    expect([other.status, other.body.personal, walletCalls()]).toEqual([200, null, 0]);
    const own = await deep(`?wallet=${W_A}`, me);
    expect(own.body.personal).toEqual({ holdingAmount: 1500, avgEntryUsd: 0.1, pnlUsd: 15, portfolioValueUsd: 350 });
    expect(walletCalls()).toBe(2);
    build(withOver([[re('/wallets/.+/balances'), bal], [re('/wallets/.+/pnl'), 500]]));
    expect((await deep(`?wallet=${W_A}`, me)).body.personal).toEqual({ holdingAmount: 1500, avgEntryUsd: null, pnlUsd: null, portfolioValueUsd: 350 });
    build(withOver([[re('/wallets/.+/balances'), 500]]));
    const none = await deep(`?wallet=${W_A}`, me);
    expect([none.status, none.body.personal, none.body.verdict.partial]).toEqual([200, null, false]);
  });

  it('fast path: the radar read runs in parallel with CoinGecko under one budget; a hanging radar answers at the budget, partial, no R19', async () => {
    const slow: RadarReader = async (mint, _b, now) => { await new Promise((r) => setTimeout(r, 300)); return { v: { mint, checks1h: 0, checks24h: 0, sgtCheckers24h: 0, votes: { danger: 10, clone: 0, safe: 0 }, savingFlags: 0 }, at: new Date(now).toISOString() }; };
    build(healthy(), undefined, { radar: slow, budgetMs: 1000, delayMs: 300 });
    const t0 = Date.now();
    const ok = await fast();
    expect([ok.status, rules(ok.body).includes('R19'), ok.body.verdict.partial]).toEqual([200, true, false]);
    expect(Date.now() - t0).toBeLessThan(550); // 300 + 300 in parallel, not in sequence
    build(healthy(), undefined, { radar: () => new Promise(() => {}), budgetMs: 400 });
    const t1 = Date.now();
    const hang = await fast();
    expect([hang.status, rules(hang.body).includes('R19'), hang.body.verdict.partial, hang.body.radar]).toEqual([200, false, true, null]);
    expect(Date.now() - t1).toBeLessThan(900);
  });

  it('SPEC 9.2: GET /v1/radar/token and X-Ray give the same numbers; the creator\'s flag is no saving flag', async () => {
    await db.insert(insiderSets).values(insiderRow(MINT, DEV, []));
    await castVotes(1, 'danger', (i) => `C${i}${'3'.repeat(40)}`, () => DEV);
    await castVotes(6, 'danger'); await castVotes(3, 'safe', undefined, undefined, 6);
    await tdb.pg`update votes set confirmed_at = now() where label = 'danger' and (wallet = ${DEV} or wallet = ${voter(0)})`;
    const x = await fast();
    const direct = await app.inject({ method: 'GET', url: `/v1/radar/token/${MINT}`, headers: { 'x-install-token': TOKEN } });
    expect(x.body.radar.votes).toEqual({ danger: 6, clone: 0, safe: 3 });
    expect(direct.json()).toEqual(x.body.radar);
    expect(x.body.radar.savingFlags).toBe(1);
    expect(x.body.radar.savingFlagIds).toHaveLength(1);
  });

});
