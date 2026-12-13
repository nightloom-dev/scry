import { generateKeyPairSync } from 'node:crypto';
import { IncidentDetail, IncidentsResponse, routes } from '@scry/shared';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import { CgClient, CreditGovernor, type CgCache } from '../cg/client.js';
import { incidentEvents, incidents, users, watches } from '../db/schema.js';
import { createTestDb } from '../testdb.js';
import { MINT, NOW, POOL, WALLET, fake, type Resp } from '../xray/testkit.js';
import { CHART_DEADLINE_MS } from './routes.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const MIN = 60_000;
const jwtKey = generateKeyPairSync('ed25519').privateKey;

/** 15 s candles from 6 minutes before `start` to 70 minutes after it, rows [unix s, o, h, l, c, v]; close = the candle's unix second (distinct, checkable). */
const candles = (start: number) => ({ data: { attributes: { ohlcv_list: Array.from({ length: (76 * 60) / 15 }, (_, i) => {
  const t = Math.floor(start / 1000) - 360 + i * 15; return [t, 1, 1, 1, t, 10];
}) } } });

describe.skipIf(!DB)('incident detail chart', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase;
  let n = 0;
  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); await db.insert(users).values({ wallet: WALLET }); });
  afterAll(async () => { await tdb.drop(); });

  const mem = () => { const m = new Map<string, string>(); return { get: async (k: string) => m.get(k) ?? null, set: async (k: string, v: string) => { m.set(k, v); } } satisfies CgCache; };
  const setup = (table: [RegExp, Resp][], clock: () => number = () => NOW, governor = new CreditGovernor(100_000)) => {
    const f = fake(table);
    const cg = new CgClient({ apiKey: 'k', cache: mem(), governor, fetch: f.fetch, sleep: async () => {}, now: clock });
    const app: FastifyInstance = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, cg, xray: { now: clock },
      auth: { db, redis: {} as never, jwtKey, sgtMints: async () => [], domain: "d", uri: "https://d", prefix: "c:" } });
    return { app, urls: f.urls };
  };
  const mk = async (o: { ageMs: number; pool?: string | null; cluster?: string; drill?: boolean }) => {
    const mint = `${MINT.slice(0, 42)}${'abcdefghijkmnopqrstuvwxyz'[n % 25]}${'abcdefghijkmnopqrstuvwxyz'[Math.floor(n++ / 25)]}`;
    const [w] = await db.insert(watches).values({ wallet: WALLET, mint, pool: o.pool === undefined ? POOL : o.pool,
      dex: 'other', cluster: o.cluster ?? 'mainnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED' }).returning();
    const startedAt = new Date(NOW - o.ageMs);
    const [i] = await db.insert(incidents).values({ watchId: w!.id, level: '3', signals: { codes: ['S1'], symbol: 'TST', drill: o.drill ?? false },
      headline: { key: 'headline.lp_removed', params: {} }, startedAt, callStatus: 'pending' }).returning();
    await db.insert(incidentEvents).values({ incidentId: i!.id, kind: 'signal', data: { text: { key: 'event.signal', params: {} } } });
    return { id: i!.id, mint, start: startedAt.getTime() };
  };
  const detail = async (app: FastifyInstance, id: string) => {
    const token = await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(WALLET).setIssuedAt().setExpirationTime('10m').sign(jwtKey);
    const r = await app.inject({ method: 'GET', url: `/v1/incidents/${id}`, headers: { authorization: `Bearer ${token}` } });
    expect(r.statusCode, r.body).toBe(200);
    return IncidentDetail.parse(r.json());
  };
  const OHLCV = /ohlcv\/second/;

  it('known pool: non-empty chart, ascending, in ms, inside the window; asks for the watched token in USD', async () => {
    const { id, mint, start } = await mk({ ageMs: 10 * MIN });
    const { app, urls } = setup([[OHLCV, candles(NOW - 10 * MIN)]]);
    const d = await detail(app, id);
    expect(d.chart.length).toBeGreaterThan(50);
    const ts = d.chart.map((p) => p[0]);
    expect(ts).toEqual([...new Set(ts)].sort((a, b) => a - b));
    expect(ts[0]).toBeGreaterThanOrEqual(start - 5 * MIN);
    expect(ts.at(-1)).toBeLessThanOrEqual(NOW); // 10 minutes old: only up to now
    expect(d.chart[0]![1]).toBe(d.chart[0]![0] / 1000);
    expect(d.events).toHaveLength(1);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain(`/pools/${POOL}/ohlcv/second?`);
    expect(urls[0]).toMatch(/aggregate=15/);
    expect(urls[0]).toContain(`token=${mint}`);
    expect(urls[0]).toContain(`before_timestamp=${Math.ceil(NOW / 15_000) * 15}`);
  });

  it('closed window: 3 hours old asks the full window, the second request is served from the long cache', async () => {
    const { id, start } = await mk({ ageMs: 180 * MIN });
    const { app, urls } = setup([[OHLCV, candles(NOW - 180 * MIN)]]);
    const a = await detail(app, id);
    await new Promise((r) => setTimeout(r, 10)); // the cache write is not awaited by the client
    const b = await detail(app, id);
    expect(urls).toHaveLength(1);
    expect(b.chart).toEqual(a.chart);
    expect(a.chart[0]![0]).toBeGreaterThanOrEqual(start - 5 * MIN);
    expect(a.chart.at(-1)![0]).toBeLessThanOrEqual(start + 60 * MIN);
    expect(a.chart.at(-1)![0]).toBeGreaterThan(start + 59 * MIN);
    expect(urls[0]).toContain(`before_timestamp=${Math.floor((start + 60 * MIN) / 1000) + 1}`);
  });

  it.each([
    ['no pool', { ageMs: 10 * MIN, pool: null }],
    ['devnet', { ageMs: 10 * MIN, cluster: 'devnet' }],
    ['drill', { ageMs: 10 * MIN, drill: true }],
  ])('%s: empty chart and no CoinGecko call', async (_n, o) => {
    const { id } = await mk(o);
    const { app, urls } = setup([[OHLCV, candles(NOW)]]);
    expect((await detail(app, id)).chart).toEqual([]);
    expect(urls).toHaveLength(0);
  });

  it.each([['hangs', 'hang' as Resp], ['429', 429], ['500', 500], ['garbage', { nope: [1, 2] }]])('CoinGecko %s: detail still answers in time with chart []', async (_n, resp) => {
    const { id } = await mk({ ageMs: 10 * MIN });
    const { app } = setup([[OHLCV, resp]]);
    const t0 = Date.now();
    const d = await detail(app, id);
    expect(Date.now() - t0).toBeLessThan(CHART_DEADLINE_MS + 700);
    expect(d.chart).toEqual([]);
    expect(d.events).toHaveLength(1);
  });

  it('the list makes no CoinGecko call and carries no chart', async () => {
    await mk({ ageMs: 10 * MIN });
    const { app, urls } = setup([[OHLCV, candles(NOW)]]);
    const token = await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(WALLET).setIssuedAt().setExpirationTime('10m').sign(jwtKey);
    const r = await app.inject({ method: 'GET', url: routes.incidents.path, headers: { authorization: `Bearer ${token}` } });
    expect(IncidentsResponse.parse(r.json()).incidents.length).toBeGreaterThan(0);
    expect(urls).toHaveLength(0);
  });

  it('open window at a 5 s poll for one minute: at most 5 CoinGecko calls; a governor refusing P2 gives chart []', async () => {
    const { id } = await mk({ ageMs: 10 * MIN });
    let t = NOW;
    const { app, urls } = setup([[OHLCV, candles(NOW - 10 * MIN)]], () => t);
    for (let k = 0; k <= 12; k++, t += 5000) { expect((await detail(app, id)).chart.length).toBeGreaterThan(0); await new Promise((r) => setTimeout(r, 5)); }
    expect(urls.length).toBeLessThanOrEqual(5);
    const gov = new CreditGovernor(100_000);
    gov.allows = (p) => p !== 2;
    const denied = setup([[OHLCV, candles(NOW - 10 * MIN)]], () => NOW, gov);
    expect((await detail(denied.app, id)).chart).toEqual([]);
    expect(denied.urls).toHaveLength(0);
  });

  it('settle time: minute 61 is still the open path (short TTL, asks up to start + 60 min); minute 63 is closed (long TTL, full window)', async () => {
    const calls = async (ageMs: number) => {
      const { id, start } = await mk({ ageMs });
      let t = NOW;
      const { app, urls } = setup([[OHLCV, candles(NOW - ageMs)]], () => t);
      await detail(app, id); await new Promise((r) => setTimeout(r, 10));
      t += 20_000; await detail(app, id);
      return { n: urls.length, first: urls[0]!, start };
    };
    const a = await calls(61 * MIN);
    expect(a.n).toBe(2);
    expect(a.first).toContain(`before_timestamp=${Math.floor((a.start + 60 * MIN) / 1000)}&`);
    const b = await calls(63 * MIN);
    expect(b.n).toBe(1);
    expect(b.first).toContain(`before_timestamp=${Math.floor((b.start + 60 * MIN) / 1000) + 1}`);
  });
});
