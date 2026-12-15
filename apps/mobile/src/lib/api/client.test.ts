import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { INSTALL_HEADER, routes, type RouteName } from '@scry/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../i18n/en';
import { t } from '../i18n';
import { formatError, isNetworkError, isTimeout } from '../format';
import { ApiClientError, INSTALL_TOKEN_KEY, REQUEST_TIMEOUT_MS, ROUTE_TIMEOUT_MS, createApi, retryAfterSec } from './client';
import { fixtures } from './fixtures';
import { RESUME_SETTLE_MS, RESUME_WAIT_MS, whenResumed, type AppStateLike } from './resumed';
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

describe('request timeout', () => {
  afterEach(() => vi.useRealTimers());
  // A dead socket: fetch never answers and only ends when the request is aborted.
  const deadSocket = ((_u: string, init: RequestInit) => new Promise((_res, rej) => init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))))) as unknown as typeof fetch;

  it('a dead socket fails with the network error after the timeout, not before', async () => {
    vi.useFakeTimers();
    const p = createApi({ baseUrl: 'http://x', store: memoryStore(), fetch: deadSocket })('xrayTicker', { params: { symbol: 'BONK' } });
    const settled = vi.fn();
    p.catch(settled);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const e = await p.catch((x: unknown) => x);
    expect(isNetworkError(e)).toBe(true);
    expect(isTimeout(e)).toBe(true);
    expect((e as Error).cause).toBeInstanceOf(DOMException);
    expect(formatError(e)).toBe(t('error.network'));
  });

  it('a body that stalls after the headers is cut by the same timeout', async () => {
    vi.useFakeTimers();
    const stalled = (async (_u: string, init: RequestInit) => ({
      ok: true, status: 200, headers: new Headers(),
      json: () => new Promise((_res, rej) => init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))),
    })) as unknown as typeof fetch;
    const p = createApi({ baseUrl: 'http://x', store: memoryStore(), fetch: stalled })('xrayTicker', { params: { symbol: 'BONK' } });
    const settled = p.catch((x: unknown) => x);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    expect(isNetworkError(await settled)).toBe(true);
  });

  it('a normal answer clears the timer and keeps its own error', async () => {
    vi.useFakeTimers();
    const api = createApi({ baseUrl: 'http://x', store: memoryStore(), fetch: (async () => json(429, { error: { code: 'rate_limited', message: 'x' } })) as typeof fetch });
    await expect(api('xrayTicker', { params: { symbol: 'BONK' } })).rejects.toMatchObject({ code: 'rate_limited' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a route the server holds on purpose is not cut at the default, only at its own limit', async () => {
    vi.useFakeTimers();
    const limit = ROUTE_TIMEOUT_MS.drillSetup!;
    expect(limit).toBeGreaterThan(REQUEST_TIMEOUT_MS);
    const p = createApi({ baseUrl: 'http://x', store: memoryStore(), fetch: deadSocket })('drillSetup', { body: {} as never });
    const settled = vi.fn();
    const outcome = p.catch((x: unknown) => { settled(); return x; });
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(limit - REQUEST_TIMEOUT_MS - 2);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(isTimeout(await outcome)).toBe(true);
  });

  it('every long route limit covers the server deadline of that route', () => {
    // server: drill setup wait 45 s, tx confirm 20 s poll + 3 s grace, exit prepare 20 s
    expect(ROUTE_TIMEOUT_MS.drillSetup).toBeGreaterThan(45_000);
    expect(ROUTE_TIMEOUT_MS.txConfirm).toBeGreaterThan(23_000);
    expect(ROUTE_TIMEOUT_MS.exitPrepare).toBeGreaterThan(20_000);
  });
});

describe('request blocked while the app is behind another activity', () => {
  afterEach(() => vi.useRealTimers());
  const blocked = () => new TypeError('Network request failed');
  const ok = () => json(200, fixtures.xrayTicker);
  const call = (f: typeof fetch, resumed?: () => Promise<boolean>) =>
    createApi({ baseUrl: 'http://x', store: memoryStore(), fetch: f, resumed })('xrayTicker', { params: { symbol: 'BONK' } });

  it('a failed request is sent once more after the app is back on screen', async () => {
    const f = vi.fn().mockRejectedValueOnce(blocked()).mockResolvedValueOnce(ok());
    await expect(call(f as unknown as typeof fetch, async () => true)).resolves.toBeTruthy();
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('no second attempt when the app was on screen all along, and none after the second failure', async () => {
    const f = vi.fn().mockRejectedValue(blocked());
    expect(isNetworkError(await call(f as unknown as typeof fetch, async () => false).catch((x: unknown) => x))).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
    await call(f as unknown as typeof fetch, async () => true).catch(() => {});
    expect(f).toHaveBeenCalledTimes(3);
  });
  it('a timeout is not sent again', async () => {
    vi.useFakeTimers();
    const dead = vi.fn((_u: string, init: RequestInit) => new Promise((_res, rej) => init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))));
    const resumed = vi.fn(async () => true);
    const p = call(dead as unknown as typeof fetch, resumed).catch((x: unknown) => x);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    expect(isTimeout(await p)).toBe(true);
    expect([dead.mock.calls.length, resumed.mock.calls.length]).toEqual([1, 0]);
  });

  const appState = (currentState: string) => {
    let listener: ((s: string) => void) | undefined;
    const remove = vi.fn();
    const app: AppStateLike = { currentState, addEventListener: (_t, l) => { listener = l; return { remove }; } };
    return { app, remove, emit: (s: string) => listener?.(s) };
  };
  it('whenResumed: false at once in the foreground; true after the app returns and the network settles; false when it never returns', async () => {
    vi.useFakeTimers();
    expect(await whenResumed(appState('active').app)).toBe(false);

    const back = appState('background');
    const settled = vi.fn();
    void whenResumed(back.app).then(settled);
    back.emit('inactive');
    back.emit('active');
    await vi.advanceTimersByTimeAsync(RESUME_SETTLE_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledWith(true);
    expect(back.remove).toHaveBeenCalledTimes(1);

    const gone = appState('background');
    const never = whenResumed(gone.app);
    await vi.advanceTimersByTimeAsync(RESUME_WAIT_MS);
    expect(await never).toBe(false);
    expect(gone.remove).toHaveBeenCalledTimes(1);
  });
});
