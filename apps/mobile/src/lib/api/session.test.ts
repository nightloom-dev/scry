import { INSTALL_HEADER } from '@scry/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_TOKEN_KEY, INSTALL_TOKEN_KEY, REFRESH_TOKEN_KEY, ApiClientError, clearSession, createApi, isSessionExpired } from './client';
import { fixtures } from './fixtures';
import { proxyTransport, rpcProxyUrl } from './rpc';
import { ensureDevice, ensureInstall, fromWalletUi, resetDevice, setDevicePrefs, siwsLogin } from './session';
import { memoryStore } from './storage';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const err = (code: string) => ({ error: { code, message: code } });
const enc = (s: string) => new TextEncoder().encode(s);
// wallet-ui 4.4.2 shape: bytes = TextEncoder(base64 string).
const signIn = async () => fromWalletUi({ account: { address: 'A', addressBase64: 'QQ==' }, signature: enc('AQI='), signedMessage: enc('Aw==') });

describe('ensureInstall single-flight', () => {
  it('two parallel calls -> one authInstall; can retry after an error', async () => {
    const store = memoryStore();
    const f = vi.fn(async () => json(200, fixtures.authInstall));
    const api = createApi({ baseUrl: 'http://x', store, fetch: f as unknown as typeof fetch });
    await Promise.all([ensureInstall(api, store, '1'), ensureInstall(api, store, '1')]);
    expect(f).toHaveBeenCalledTimes(1);

    const bad = vi.fn(async () => json(500, err('boom')));
    const store2 = memoryStore();
    const api2 = createApi({ baseUrl: 'http://x', store: store2, fetch: bad as unknown as typeof fetch });
    await expect(ensureInstall(api2, store2, '1')).rejects.toThrow();
    await expect(ensureInstall(api2, store2, '1')).rejects.toThrow();
    expect(bad).toHaveBeenCalledTimes(2);
  });
});

describe('SIWS and session storage (mock)', () => {
  it('installToken once on first start; siws stores JWT and refresh', async () => {
    const store = memoryStore();
    const api = createApi({ baseUrl: 'http://x', store, mock: true });
    await ensureInstall(api, store, '1');
    expect(await store.get(INSTALL_TOKEN_KEY)).toBe('install-token-fixture-only');
    await store.set(INSTALL_TOKEN_KEY, 'kept-token-1234567');
    await ensureInstall(api, store, '1');
    expect(await store.get(INSTALL_TOKEN_KEY)).toBe('kept-token-1234567');

    const s = await siwsLogin(api, 'devnet', signIn);
    expect(await store.get(ACCESS_TOKEN_KEY)).toBe(s.accessToken);
    expect(await store.get(REFRESH_TOKEN_KEY)).toBe(s.refreshToken);

    await clearSession(store);
    expect(await store.get(ACCESS_TOKEN_KEY)).toBeNull();
    expect(await store.get(REFRESH_TOKEN_KEY)).toBeNull();
  });

  it('verify receives the challenge and the wallet base64 output', async () => {
    const f = vi.fn(async (url: string) => json(200, String(url).includes('challenge') ? fixtures.siwsChallenge : fixtures.siwsVerify));
    const api = createApi({ baseUrl: 'http://x', store: memoryStore(), fetch: f as unknown as typeof fetch });
    await siwsLogin(api, 'devnet', signIn);
    const body = JSON.parse((f.mock.calls[1] as unknown as [string, RequestInit])[1].body as string);
    expect(body.input).toEqual(fixtures.siwsChallenge);
    expect(body.output).toEqual({ account: { address: 'A', publicKey: 'QQ==' }, signature: 'AQI=', signedMessage: 'Aw==' });
  });
});

describe('refresh on 401', () => {
  const setup = async (handler: (url: string, init: RequestInit) => Response) => {
    const store = memoryStore();
    await store.set(INSTALL_TOKEN_KEY, 'install-token-1234');
    await store.set(ACCESS_TOKEN_KEY, 'old');
    await store.set(REFRESH_TOKEN_KEY, 'r1');
    const f = vi.fn(async (url: string, init: RequestInit) => handler(url, init));
    return { store, f, api: createApi({ baseUrl: 'http://x', store, fetch: f as unknown as typeof fetch }) };
  };
  const bearer = (init: RequestInit) => (init.headers as Record<string, string>).authorization;

  it('401 -> authRefresh -> retry with the new JWT, tokens saved', async () => {
    const { store, f, api } = await setup((url, init) =>
      url.endsWith('/auth/refresh') ? json(200, { ...(fixtures.siwsVerify as object), accessToken: 'new', refreshToken: 'r2' })
        : bearer(init) === 'Bearer new' ? json(200, fixtures.guards) : json(401, err('unauthorized')));
    await expect(api('guards', { query: { cluster: 'devnet' } as never })).resolves.toBeDefined();
    expect(f).toHaveBeenCalledTimes(3);
    expect(await store.get(ACCESS_TOKEN_KEY)).toBe('new');
    expect(await store.get(REFRESH_TOKEN_KEY)).toBe('r2');
    expect(JSON.parse((f.mock.calls[1] as unknown as [string, RequestInit])[1].body as string)).toEqual({ refreshToken: 'r1' });
  });

  it('parallel 401s -> one refresh', async () => {
    const { f, api } = await setup((url, init) =>
      url.endsWith('/auth/refresh') ? json(200, { ...(fixtures.siwsVerify as object), accessToken: 'new' })
        : bearer(init) === 'Bearer new' ? json(200, fixtures.guards) : json(401, err('unauthorized')));
    await Promise.all([api('guards', { query: { cluster: 'devnet' } as never }), api('guards', { query: { cluster: 'devnet' } as never })]);
    expect(f.mock.calls.filter(([u]) => String(u).endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('refresh failed -> session cleared, 401 error, no loop', async () => {
    const { store, f, api } = await setup((url) => json(401, err(url.endsWith('/auth/refresh') ? 'refresh_invalid' : 'unauthorized')));
    await expect(api('guards', { query: { cluster: 'devnet' } as never })).rejects.toMatchObject({ status: 401 });
    expect(f).toHaveBeenCalledTimes(2);
    expect(await store.get(ACCESS_TOKEN_KEY)).toBeNull();
    expect(await store.get(REFRESH_TOKEN_KEY)).toBeNull();
  });

  it('refresh rejected with 4xx -> session_expired (recognized by isSessionExpired), 5xx is not', async () => {
    const { api } = await setup(() => json(401, err('x')));
    const e = await api('guards', { query: { cluster: 'devnet' } as never }).catch((x: unknown) => x);
    expect(isSessionExpired(e)).toBe(true);
    expect(isSessionExpired(new ApiClientError('unauthorized', 'x', 401))).toBe(false);
    expect(isSessionExpired(new Error('x'))).toBe(false);
    const { api: api5 } = await setup((url) => json(url.endsWith('/auth/refresh') ? 503 : 401, err('x')));
    expect(isSessionExpired(await api5('guards', { query: { cluster: 'devnet' } as never }).catch((x: unknown) => x))).toBe(false);
  });

  it('refresh failed with 5xx -> session kept', async () => {
    const { store, api } = await setup((url) => json(url.endsWith('/auth/refresh') ? 503 : 401, err('x')));
    await expect(api('guards', { query: { cluster: 'devnet' } as never })).rejects.toMatchObject({ status: 401 });
    expect(await store.get(REFRESH_TOKEN_KEY)).toBe('r1');
  });

  it('the retry is also 401 -> no second refresh', async () => {
    const { f, api } = await setup((url) =>
      url.endsWith('/auth/refresh') ? json(200, { ...(fixtures.siwsVerify as object), accessToken: 'new' }) : json(401, err('unauthorized')));
    await expect(api('guards', { query: { cluster: 'devnet' } as never })).rejects.toMatchObject({ status: 401 });
    expect(f).toHaveBeenCalledTimes(3);
  });
});

describe('RPC through the proxy', () => {
  it('proxy URL only when the API is set and not in the mock', () => {
    expect(rpcProxyUrl('mainnet', { baseUrl: 'https://api.scry.app/', mock: false })).toBe('https://api.scry.app/v1/rpc/mainnet');
    expect(rpcProxyUrl('devnet', { baseUrl: undefined, mock: false })).toBeUndefined();
    expect(rpcProxyUrl('devnet', { baseUrl: 'https://api.scry.app', mock: true })).toBeUndefined();
  });

  it('transport sends installToken and returns the JSON-RPC response', async () => {
    const store = memoryStore();
    await store.set(INSTALL_TOKEN_KEY, 'tok');
    const f = vi.fn(async () => json(200, { jsonrpc: '2.0', id: 1, result: 5 }));
    const out = await proxyTransport('http://x/v1/rpc/devnet', store, f as unknown as typeof fetch)({ payload: { id: 1 } });
    expect(out).toEqual({ jsonrpc: '2.0', id: 1, result: 5 });
    expect(((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>)[INSTALL_HEADER]).toBe('tok');
  });
});

describe('ensureDevice (POST /v1/devices)', () => {
  beforeEach(resetDevice);
  const setup = (token: string | Error) => {
    let listener: (t: string) => void = () => {};
    const push = {
      getToken: async () => { if (token instanceof Error) throw token; return token; },
      addTokenListener: (cb: (t: string) => void) => { listener = cb; },
    };
    const store = memoryStore();
    void store.set(INSTALL_TOKEN_KEY, 'inst-token-1234567');
    const f = vi.fn(async () => json(200, fixtures.devices));
    const api = createApi({ baseUrl: 'http://x', store, fetch: f as unknown as typeof fetch });
    const bodies = () => (f.mock.calls as unknown as [string, RequestInit][]).map((c) => JSON.parse(c[1].body as string));
    return { push, api, f, bodies, emit: (t: string) => listener(t) };
  };

  it('posts /devices with the token, re-sends on a new token or a prefs change; the second call is a no-op', async () => {
    const { push, api, f, bodies, emit } = setup('tok1');
    await ensureDevice(api, push, '1.2');
    await ensureDevice(api, push, '1.2');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://x/v1/devices');
    expect(new Headers(init.headers).get(INSTALL_HEADER)).toBe('inst-token-1234567');
    expect(bodies()).toEqual([{ fcmToken: 'tok1', locale: 'en', sensitivity: 'normal', appVersion: '1.2' }]);
    emit('tok2');
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(2));
    expect(bodies()[1].fcmToken).toBe('tok2');
    await setDevicePrefs({ sensitivity: 'combat' });
    expect(bodies()[2]).toMatchObject({ fcmToken: 'tok2', sensitivity: 'combat' });
  });

  it('empty token or getToken failure (FCM off): no request; a later token: the request is sent', async () => {
    for (const token of ['', new Error('FCM disabled')]) {
      resetDevice();
      const { push, api, f } = setup(token);
      await ensureDevice(api, push, '1');
      expect(f).not.toHaveBeenCalled();
    }
    resetDevice();
    const { push, api, f, emit } = setup('');
    await ensureDevice(api, push, '1');
    emit('late');
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
  });

  it('failed send: ensureDevice does not throw, the next call retries, after success it is a no-op', async () => {
    const { push, api, f } = setup('tok');
    f.mockImplementationOnce(async () => json(500, err('boom')));
    await ensureDevice(api, push, '1');
    expect(f).toHaveBeenCalledTimes(1);
    await ensureDevice(api, push, '1');
    expect(f).toHaveBeenCalledTimes(2);
    await ensureDevice(api, push, '1');
    expect(f).toHaveBeenCalledTimes(2);
  });
});
