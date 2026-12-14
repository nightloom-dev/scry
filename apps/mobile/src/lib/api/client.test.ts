import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { INSTALL_HEADER, routes, type RouteName } from '@scry/shared';
import { describe, expect, it, vi } from 'vitest';
import { en } from '../i18n/en';
import { t } from '../i18n';
import { ApiClientError, INSTALL_TOKEN_KEY, createApi, retryAfterSec } from './client';
import { fixtures } from './fixtures';
import { memoryStore } from './storage';

const mockApi = () => createApi({ baseUrl: 'http://x', store: memoryStore(), mock: true });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe('fixture mock', () => {
  it('every route fixture passes the zod response schema', async () => {
    const api = mockApi();
    for (const name of Object.keys(fixtures) as RouteName[]) await expect(api(name), name).resolves.toBeDefined();
  });

  it('all fixture files named after a route are wired into the map', () => {
    const dir = fileURLToPath(new URL('../../../../../packages/shared/fixtures/', import.meta.url));
    const names = new Set(readdirSync(dir).map((f) => f.split('.')[0]).filter((n) => n in routes));
    for (const n of names) expect(fixtures, n).toHaveProperty(n);
  });

  it('route without a fixture -> mock_missing', async () => {
    await expect(mockApi()('deleteMe')).rejects.toMatchObject({ code: 'mock_missing' });
  });

  it('authInstall stores installToken', async () => {
    const store = memoryStore();
    await createApi({ baseUrl: 'http://x', store, mock: true })('authInstall', { body: { platform: 'android', appVersion: '1' } });
    expect(await store.get(INSTALL_TOKEN_KEY)).toBe('install-token-fixture-only');
  });
});

describe('network client', () => {
  it('builds the URL, sends installToken, validates the response', async () => {
    const store = memoryStore();
    await store.set(INSTALL_TOKEN_KEY, 'tok');
    const fetchMock = vi.fn(async () => json(200, fixtures.xrayTicker));
    const api = createApi({ baseUrl: 'http://x', store, fetch: fetchMock as unknown as typeof fetch });
    await api('xrayTicker', { params: { symbol: 'SOL' } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://x/v1/xray/ticker/SOL');
    expect((init.headers as Record<string, string>)[INSTALL_HEADER]).toBe('tok');
  });

  it('a response that violates the schema -> validation error', async () => {
    const api = createApi({ baseUrl: 'http://x', store: memoryStore(), fetch: (async () => json(200, { nope: 1 })) as typeof fetch });
    await expect(api('xrayTicker', { params: { symbol: 'SOL' } })).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('query drops undefined values; a route with a body always sends a JSON body', async () => {
    const fetchMock = vi.fn(async () => json(200, {}));
    const api = createApi({ baseUrl: 'http://x', store: memoryStore(), fetch: fetchMock as unknown as typeof fetch });
    await api('guards', { query: { cluster: 'mainnet', wallet: undefined } as never }).catch(() => {});
    await api('incidentAck', { params: { id: 'i1' } }).catch(() => {});
    const [[u1], [, init2]] = fetchMock.mock.calls as unknown as [[string], [string, RequestInit]];
    expect(u1).toBe('http://x/v1/guards?cluster=mainnet');
    expect(init2.body).toBe('{}');
  });

  it('{error} -> ApiClientError with code and status', async () => {
    const api = createApi({
      baseUrl: 'http://x',
      store: memoryStore(),
      fetch: (async () => json(429, { error: { code: 'rate_limited', message: 'slow down' } })) as typeof fetch,
    });
    const err = await api('discover', { query: {} as never }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err).toMatchObject({ code: 'rate_limited', status: 429, message: 'slow down' });
  });

  it('429 with Retry-After -> retryAfterSec from the header', async () => {
    const res = () => new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'slow' } }), { status: 429, headers: { 'retry-after': '600' } });
    const api = createApi({ baseUrl: 'http://x', store: memoryStore(), fetch: (async () => res()) as typeof fetch });
    await expect(api('discover', { query: {} as never })).rejects.toMatchObject({ code: 'rate_limited', retryAfterSec: 600 });
  });

  it('retryAfterSec: whole seconds only', () => {
    expect([retryAfterSec('600'), retryAfterSec('abc'), retryAfterSec(null)]).toEqual([600, undefined, undefined]);
  });

  it('non-JSON error -> http_error', async () => {
    const api = createApi({ baseUrl: 'http://x', store: memoryStore(), fetch: (async () => new Response('boom', { status: 502 })) as typeof fetch });
    await expect(api('guards', { query: {} as never })).rejects.toMatchObject({ code: 'http_error', status: 502 });
  });
});

describe('i18n t()', () => {
  it('substitutes params in both call forms', () => {
    expect(t('headline.lp_removed', { pct: 42 })).toBe('Liquidity pulled: -42%');
    expect(t({ key: 'fact.pool_young', params: { age: '3h' } })).toBe('Pool is only 3h old');
  });
  it('an unknown key and a missing param stay visible', () => {
    expect(t('no.such.key')).toBe('no.such.key');
    expect(t('headline.lp_removed')).toBe('Liquidity pulled: -{pct}%');
  });
  it('all I18n.key values from the fixtures are in the en dictionary', () => {
    const keys = new Set<string>();
    const walk = (o: unknown): void => {
      if (!o || typeof o !== 'object') return;
      const k = (o as { key?: unknown }).key;
      if (typeof k === 'string' && 'params' in o) keys.add(k);
      Object.values(o).forEach(walk);
    };
    walk(Object.values(fixtures));
    for (const k of keys) expect(en, k).toHaveProperty([k]);
  });
});

describe('mock: fixture variant by mint', () => {
  it('xrayToken picks the variant by params.mint, otherwise the default', async () => {
    const api = mockApi();
    const clean = await api('xrayToken', { params: { mint: 'BPSNNGDxoCyzDn29YgroS3MV4dqku18a2gAkKciiWyNL' } });
    expect(clean.verdict.level).toBe('CLEAN');
    const danger = await api('xrayToken', { params: { mint: '3ssjFWv3QX4ni9GE4rkUV41yZk1AFeryJjQ36BdZRB5F' } });
    expect(danger.verdict.level).toBe('DANGER');
    const deepClean = await api('xrayTokenDeep', { params: { mint: 'BPSNNGDxoCyzDn29YgroS3MV4dqku18a2gAkKciiWyNL' } });
    expect(deepClean.verdict.level).toBe('CLEAN');
    const other = await api('xrayToken', { params: { mint: 'unknown' } });
    expect(other.token.mint).toBe(clean.token.mint);
  });
});
