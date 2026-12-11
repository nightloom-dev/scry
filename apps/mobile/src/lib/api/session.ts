// Сессия кошелька поверх api (§4.14): installToken при первом старте, SIWS-вход, выход.
import type { Cluster, Session, SiwsInput } from '@scry/shared';
import { ACCESS_TOKEN_KEY, INSTALL_TOKEN_KEY, clearSession, type createApi } from './client';
import type { TokenStore } from './storage';

type Api = ReturnType<typeof createApi>;

/** Результат wallet signIn: байты (как в wallet-ui) + base64 публичного ключа из аккаунта. */
export type WalletSignInResult = { account: { address: string; addressBase64: string }; signature: Uint8Array; signedMessage: Uint8Array };

export const toBase64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

export async function ensureInstall(api: Api, store: TokenStore, appVersion: string) {
  if (await store.get(INSTALL_TOKEN_KEY)) return;
  await api('authInstall', { body: { platform: 'android', appVersion } });
}

/** challenge → signIn в кошельке → verify; JWT и refresh сохраняет клиент. */
export async function siwsLogin(api: Api, cluster: Cluster, signIn: (input: SiwsInput) => Promise<WalletSignInResult>): Promise<Session> {
  const input = await api('siwsChallenge', { query: { cluster } });
  const r = await signIn(input);
  return api('siwsVerify', {
    body: {
      input,
      output: {
        account: { address: r.account.address, publicKey: r.account.addressBase64 },
        signature: toBase64(r.signature),
        signedMessage: toBase64(r.signedMessage),
      },
    },
  });
}

export const hasSession = async (store: TokenStore) => !!(await store.get(ACCESS_TOKEN_KEY));
export const logout = clearSession;
