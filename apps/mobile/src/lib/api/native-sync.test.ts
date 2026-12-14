import { describe, expect, it, vi } from 'vitest';
import { clearSession, createApi } from './client';
import { fixtures } from './fixtures';
import { syncNativeSession } from './native-sync';
import { ensureInstall } from './session';
import { memoryStore } from './storage';

const env = { baseUrl: 'http://api' };

describe('session sync to native', () => {
  it('authInstall → siwsVerify → authRefresh → clearSession', async () => {
    const setSession = vi.fn(async () => {});
    const store = syncNativeSession(memoryStore(), setSession, env);
    const body = (url: string) => (url.endsWith('/auth/refresh') ? { ...(fixtures.siwsVerify as object), accessToken: 'new-jwt', refreshToken: 'r2' } : fixtures[url.endsWith('/auth/install') ? 'authInstall' : 'siwsVerify']);
    const f = async (url: string) => new Response(JSON.stringify(body(String(url))), { status: 200 });
    const api = createApi({ baseUrl: 'http://x', store, fetch: f as unknown as typeof fetch });
    const last = () => (setSession.mock.calls.at(-1) as unknown as [Record<string, unknown>])[0];

    await api('authInstall', { body: { platform: 'android', appVersion: '1' } });
    expect(last()).toMatchObject({ apiBase: 'http://api', installToken: 'install-token-fixture-only' });
    expect(last().jwt).toBeUndefined();

    await api('siwsVerify', { body: {} as never });
    expect(last().jwt).toBeTruthy();
    expect(last().jwt).toBe(await store.get('accessToken'));

    await api('authRefresh', { body: { refreshToken: 'r' } });
    expect(last().jwt).toBe('new-jwt');

    await clearSession(store);
    expect(last()).toMatchObject({ installToken: 'install-token-fixture-only' });
    expect(last().jwt).toBeUndefined();
  });

  it('setSession is not called in the mock', async () => {
    const setSession = vi.fn(async () => {});
    const store = syncNativeSession(memoryStore(), setSession, { mock: true });
    await store.set('installToken', 't');
    expect(setSession).not.toHaveBeenCalled();
  });

  it('a native error does not break the token write', async () => {
    const store = syncNativeSession(memoryStore(), async () => { throw new Error('no native'); }, env);
    await store.set('installToken', 't');
    expect(await store.get('installToken')).toBe('t');
  });

  it('start with an existing installToken: ensureInstall pushes the current session once', async () => {
    const setSession = vi.fn(async () => {});
    const inner = memoryStore();
    await inner.set('installToken', 'old');
    await inner.set('accessToken', 'jwt0');
    const store = syncNativeSession(inner, setSession, env);
    const api = createApi({ baseUrl: 'http://x', store, mock: true });
    await ensureInstall(api, store, '1');
    await vi.waitFor(() => expect(setSession).toHaveBeenCalledTimes(1));
    await ensureInstall(api, store, '1');
    await new Promise((r) => setTimeout(r, 0));
    expect(setSession).toHaveBeenCalledTimes(1);
    expect(setSession).toHaveBeenCalledWith({ apiBase: 'http://api', installToken: 'old', jwt: 'jwt0', locale: 'en' });
  });
});
