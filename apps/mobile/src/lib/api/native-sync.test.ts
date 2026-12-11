import { describe, expect, it, vi } from 'vitest';
import { clearSession, createApi } from './client';
import { fixtures } from './fixtures';
import { syncNativeSession } from './native-sync';
import { memoryStore } from './storage';

describe('синхронизация сессии в натив', () => {
  it('authInstall → siwsVerify → authRefresh → clearSession', async () => {
    const setSession = vi.fn(async () => {});
    const store = syncNativeSession(memoryStore(), 'http://api', setSession);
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

  it('ошибка натива не ломает запись токена', async () => {
    const store = syncNativeSession(memoryStore(), 'http://api', async () => { throw new Error('no native'); });
    await store.set('installToken', 't');
    expect(await store.get('installToken')).toBe('t');
  });
});
