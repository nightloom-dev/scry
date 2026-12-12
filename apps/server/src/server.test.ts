import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './api/app.js';
import { loadConfig, parseTrustProxy } from './config.js';
import { runMigrations } from './db/migrate.js';

const ok = async () => 1;
const fail = async () => { throw new Error('down'); };

describe('config', () => {
  it('empty variables mean unset: optionals undefined, defaults apply', () => {
    const empty = Object.fromEntries(['PORT', 'HOST', 'JWT_PRIVATE_KEY', 'SIWS_DOMAIN', 'SIWS_URI', 'SOLANA_RPC_URL', 'TRUST_PROXY',
      'HELIUS_API_KEY', 'HELIUS_MAINNET_URL', 'HELIUS_DEVNET_URL', 'COINGECKO_API_KEY', 'CG_DAILY_CREDIT_BUDGET'].map((k) => [k, '']));
    const c = loadConfig({ DATABASE_URL: 'postgres://x', REDIS_URL: 'redis://x', ...empty });
    expect(c).toMatchObject({
      PORT: 8787, HOST: '0.0.0.0', SIWS_DOMAIN: 'scry.nightloom.dev', SIWS_URI: 'https://scry.nightloom.dev',
      HELIUS_MAINNET_URL: 'https://mainnet.helius-rpc.com', HELIUS_DEVNET_URL: 'https://devnet.helius-rpc.com',
    });
    for (const k of ['JWT_PRIVATE_KEY', 'SOLANA_RPC_URL', 'TRUST_PROXY', 'HELIUS_API_KEY', 'COINGECKO_API_KEY'] as const) {
      expect(c[k]).toBeUndefined();
    }
  });
  it('parseTrustProxy: unset/empty = off, IP/CIDR/range list ok, hop counts and junk rejected', () => {
    expect(parseTrustProxy(loadConfig({ DATABASE_URL: 'x', REDIS_URL: 'y', TRUST_PROXY: '' }).TRUST_PROXY)).toBe(false);
    expect(() => parseTrustProxy('2')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxy('10.0.0.0/99')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxy('nonsense')).toThrow(/TRUST_PROXY/);
    expect(parseTrustProxy('uniquelocal')).toBe('uniquelocal');
    expect(parseTrustProxy('10.0.0.0/8,127.0.0.1')).toBe('10.0.0.0/8,127.0.0.1');
  });
  it('treats an empty COINGECKO_API_KEY as unset', () => {
    expect(loadConfig({ DATABASE_URL: 'postgres://x', REDIS_URL: 'redis://x', COINGECKO_API_KEY: '' }).COINGECKO_API_KEY).toBeUndefined();
  });
  it('treats an empty HELIUS_API_KEY as unset', () => {
    expect(loadConfig({ DATABASE_URL: 'postgres://x', REDIS_URL: 'redis://x', HELIUS_API_KEY: '' }).HELIUS_API_KEY).toBeUndefined();
  });

  it('defaults PORT to 8787', () => {
    expect(loadConfig({ DATABASE_URL: 'postgres://x', REDIS_URL: 'redis://x' }).PORT).toBe(8787);
  });
  it('rejects missing vars and names them without leaking values', () => {
    expect(() => loadConfig({ DATABASE_URL: 'postgres://u:secret@h/d' })).toThrow(/REDIS_URL/);
    expect(() => loadConfig({ DATABASE_URL: 'postgres://u:secret@h/d' })).not.toThrow(/secret/);
  });
});

describe('http (no services)', () => {
  const app = buildApp({ pingDb: ok, pingRedis: fail });
  afterAll(() => app.close());

  it('404 uses the error shape', async () => {
    const r = await app.inject('/nope');
    expect(r.statusCode).toBe(404);
    expect(r.json()).toEqual({ error: { code: 'not_found', message: 'route not found' } });
  });
  it('unhandled errors become 500 {error} without internals', async () => {
    const a = buildApp({ pingDb: ok, pingRedis: ok });
    a.get('/boom', async () => { throw new Error('secret detail'); });
    const r = await a.inject('/boom');
    expect(r.statusCode).toBe(500);
    expect(r.json()).toEqual({ error: { code: 'internal', message: 'internal error' } });
  });
  it('4xx errors keep their status', async () => {
    const r = await app.inject({ method: 'POST', url: '/health' });
    expect(r.statusCode).toBe(404);
    const a = buildApp({ pingDb: ok, pingRedis: ok });
    a.post('/j', async () => 1);
    const bad = await a.inject({ method: 'POST', url: '/j', headers: { 'content-type': 'application/json' }, payload: '{' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBeTypeOf('string');
  });
  it('/health is 503 when a dependency is down', async () => {
    const r = await app.inject('/health');
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({ db: true, redis: false });
  });
  it('/metrics is Prometheus text and counts requests', async () => {
    await app.inject('/nope');
    const r = await app.inject('/metrics');
    expect(r.headers['content-type']).toContain('text/plain');
    expect(r.body).toContain('# TYPE scry_up gauge\nscry_up 1\n');
    expect(r.body).toMatch(/scry_http_requests_total\{method="GET",status="404"\} \d+/);
  });
});

const DB = process.env.SCRY_TEST_DATABASE_URL;
const REDIS = process.env.SCRY_TEST_REDIS_URL;

describe.skipIf(!DB || !REDIS)('integration (Postgres + Redis)', () => {
  // generated SQL is qualified with "public", so a schema won't isolate it: use a throwaway database
  const name = `scry_test_${randomBytes(4).toString('hex')}`;
  let url = '';
  let admin: postgres.Sql;
  let pg: postgres.Sql;
  let redis: Redis;

  beforeAll(async () => {
    url = DB!.replace(/\/[^/?]+(\?|$)/, `/${name}$1`);
    admin = postgres(DB!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`create database ${name}`);
    pg = postgres(url, { max: 2, onnotice: () => {} });
    redis = new Redis(REDIS!);
  });
  afterAll(async () => {
    await pg.end();
    await admin.unsafe(`drop database ${name} with (force)`);
    await admin.end();
    redis.disconnect();
  });

  it('migrations apply (twice, concurrently) and create the §10 tables', async () => {
    await Promise.all([runMigrations(url), runMigrations(url)]);
    const rows = await pg`select table_name from information_schema.tables where table_schema = 'public'`;
    const names = rows.map((r) => r.table_name);
    for (const t of ['users', 'watches', 'incidents', 'executions', 'token_index', 'audit_log']) expect(names).toContain(t);
    expect(names).toHaveLength(22);
  });

  it('allows one active watch per (wallet, mint, cluster)', async () => {
    const row = (status: string) => pg`insert into watches (wallet, mint, pool, dex, cluster, mode, sensitivity, status)
      values ('w', 'm', 'p', 'pumpswap', 'devnet', 'auto', 'normal', ${status})`;
    await row('ARMED');
    await expect(row('CALL_ONLY')).rejects.toThrow(/watches_active_uq/);
    await pg`update watches set status = 'EXECUTED'`;
    await row('ARMED');
    await pg`update watches set status = 'CANCELLED' where status = 'ARMED'`;
    await row('ARMED');
  });

  it('/health is 200 with real Postgres and Redis', async () => {
    const db = drizzle(pg);
    const app = buildApp({ pingDb: () => db.execute(sql`select 1`), pingRedis: () => redis.ping() });
    const r = await app.inject('/health');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ db: true, redis: true });
    await app.close();
  });
});
