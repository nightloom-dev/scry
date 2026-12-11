import type { SessionInput } from '../../../modules/scry-native';
import { ACCESS_TOKEN_KEY, INSTALL_TOKEN_KEY } from './client';
import type { TokenStore } from './storage';

/** Обёртка TokenStore: после каждой записи токена кладёт актуальную сессию в натив (§4.2, §4.10 п.7), чтобы ack из Red Phone шёл без JS. */
export function syncNativeSession(
  store: TokenStore,
  apiBase: string,
  setSession: (s: SessionInput) => Promise<void>,
): TokenStore {
  const push = async () => {
    const installToken = await store.get(INSTALL_TOKEN_KEY);
    if (!installToken) return;
    const jwt = (await store.get(ACCESS_TOKEN_KEY)) ?? undefined;
    // ponytail: локаль пока только EN (RU в M3); при появлении выбора языка — брать из i18n.
    await setSession({ apiBase, installToken, jwt, locale: 'en' }).catch(() => {}); // натив недоступен — не ломаем вход
  };
  return {
    get: (k) => store.get(k),
    set: async (k, v) => { await store.set(k, v); await push(); },
    remove: async (k) => { await store.remove(k); await push(); },
  };
}
