// Wallet session on top of api: installToken on first start, SIWS sign-in, sign-out.
import type { Cluster, DeviceRequest, Session, SiwsInput } from '@scry/shared';
import type { z } from 'zod';
import { INSTALL_TOKEN_KEY, type createApi } from './client';
import { lang } from '../i18n';
import type { TokenStore } from './storage';

type Api = ReturnType<typeof createApi>;

/** Wallet signIn result: signature and signedMessage are base64 strings, as the wallet returned them. */
export type WalletSignInResult = { account: { address: string; addressBase64: string }; signature: string; signedMessage: string };

type WalletUiSignIn = { account: { address: string; addressBase64: string }; signature: Uint8Array; signedMessage: Uint8Array };

// Limitation: wallet-ui 4.4.2 returns signature/signed_message as TextEncoder(base64 string), not as raw bytes;
// we decode back to the original base64. Remove when wallet-ui is updated, if the format is fixed.
export const fromWalletUi = (r: WalletUiSignIn): WalletSignInResult => ({
  account: r.account,
  signature: new TextDecoder().decode(r.signature),
  signedMessage: new TextDecoder().decode(r.signedMessage),
});

let installing: Promise<void> | undefined;

/** Single-flight: MainActivity and the sheet (two AppProviders in one runtime) make one authInstall; the promise is reset on completion. */
export function ensureInstall(api: Api, store: TokenStore, appVersion: string): Promise<void> {
  installing ??= (async () => {
    if (await store.get(INSTALL_TOKEN_KEY)) {
      void store.sync?.().catch(() => {}); // the token already exists: native may still be empty; do not block the sheet's resolve
      return;
    }
    await api('authInstall', { body: { platform: 'android', appVersion } });
  })().finally(() => { installing = undefined; });
  return installing;
}

type Push = { getToken: () => Promise<string>; addTokenListener: (cb: (token: string) => void) => unknown };
type DevicePrefs = Pick<z.infer<typeof DeviceRequest>, 'locale' | 'sensitivity'>;

let device: { prefs: DevicePrefs; token: string; ok: boolean; send: () => Promise<void> } | undefined;

/** Device registration (POST /v1/devices): subscribe and getToken once per runtime (MainActivity and the sheet share JS), re-sent when the token changes.
 *  An empty token or a getToken failure (FCM off) sends no request and raises no error. Needs installToken, so call after ensureInstall.
 *  A failed send is retried on the next call (every AppProviders mount); after success the call is a no-op. */
export async function ensureDevice(api: Api, push: Push, appVersion: string, sensitivity: DevicePrefs['sensitivity'] = 'normal'): Promise<void> {
  if (device) {
    if (!device.ok) await device.send();
    return;
  }
  const d = (device = {
    prefs: { locale: lang, sensitivity } satisfies DevicePrefs, // the locale is always en (English-only app), sensitivity comes from Settings
    token: '',
    ok: false as boolean,
    send: async () => {
      if (!d.token) return;
      d.ok = await api('devices', { body: { fcmToken: d.token, ...d.prefs, appVersion } }).then(() => true, () => false);
    },
  });
  push.addTokenListener((token) => { d.token = token; void d.send(); });
  const t = await push.getToken().catch(() => '');
  if (!d.token && t) { d.token = t; await d.send(); } // do not overwrite a token that the listener delivered earlier
}

/** Locale/sensitivity change -> re-register (no-op before ensureDevice or without a token). */
export async function setDevicePrefs(p: Partial<DevicePrefs>): Promise<void> {
  if (!device) return;
  Object.assign(device.prefs, p);
  await device.send();
}

/** For tests only. */
export const resetDevice = () => { device = undefined; };

/** challenge -> signIn in the wallet -> verify; the client stores the JWT and refresh token. */
export async function siwsLogin(api: Api, cluster: Cluster, signIn: (input: SiwsInput) => Promise<WalletSignInResult>): Promise<Session> {
  const input = await api('siwsChallenge', { query: { cluster } });
  const r = await signIn(input);
  return api('siwsVerify', {
    body: {
      input,
      output: {
        account: { address: r.account.address, publicKey: r.account.addressBase64 },
        signature: r.signature,
        signedMessage: r.signedMessage,
      },
    },
  });
}

