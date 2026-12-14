import type { SessionInput } from '../../../modules/scry-native';
import { ACCESS_TOKEN_KEY, INSTALL_TOKEN_KEY, apiBase, apiEnv } from './client';
import { lang } from '../i18n';
import type { TokenStore } from './storage';

/** TokenStore wrapper: after every token write it pushes the current session to native, so the Red Phone ack works without JS. In the mock it is the store itself. */
export function syncNativeSession(
  store: TokenStore,
  setSession: (s: SessionInput) => Promise<void>,
  env: { baseUrl?: string; mock?: boolean } = apiEnv,
): TokenStore {
  if (env.mock) return store;
  let synced = false;
  const sync = async () => {
    const installToken = await store.get(INSTALL_TOKEN_KEY);
    if (!installToken) return;
    const jwt = (await store.get(ACCESS_TOKEN_KEY)) ?? undefined;
    await setSession({ apiBase: apiBase(env), installToken, jwt, locale: lang }).catch(() => {
      if (typeof __DEV__ !== 'undefined' && __DEV__) console.warn('setSession failed'); // do not log the session or error: they contain tokens
    });
  };
  return {
    get: (k) => store.get(k),
    set: async (k, v) => { await store.set(k, v); await sync(); },
    remove: async (k) => { await store.remove(k); await sync(); },
    sync: async () => { // initial push, once per process
      if (synced) return;
      synced = true;
      await sync();
    },
  };
}
