import type { SessionInput } from '../../../modules/scry-native';
import { ACCESS_TOKEN_KEY, INSTALL_TOKEN_KEY, apiBase, apiEnv } from './client';
import type { TokenStore } from './storage';

/** Обёртка TokenStore: после каждой записи токена кладёт актуальную сессию в натив (§4.2, §4.10 п.7), чтобы ack из Red Phone шёл без JS. В моке — сам store. */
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
    // ponytail: локаль пока только EN (RU в M3); при появлении выбора языка — брать из i18n.
    await setSession({ apiBase: apiBase(env), installToken, jwt, locale: 'en' }).catch(() => {
      if (typeof __DEV__ !== 'undefined' && __DEV__) console.warn('setSession failed'); // без содержимого: там токены
    });
  };
  return {
    get: (k) => store.get(k),
    set: async (k, v) => { await store.set(k, v); await sync(); },
    remove: async (k) => { await store.remove(k); await sync(); },
    sync: async () => { // стартовый push — один раз за процесс
      if (synced) return;
      synced = true;
      await sync();
    },
  };
}
