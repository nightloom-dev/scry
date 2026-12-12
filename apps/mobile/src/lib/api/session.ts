// Сессия кошелька поверх api (§4.14): installToken при первом старте, SIWS-вход, выход.
import type { Cluster, DeviceRequest, Session, SiwsInput } from '@scry/shared';
import type { z } from 'zod';
import { INSTALL_TOKEN_KEY, type createApi } from './client';
import { lang } from '../i18n';
import type { TokenStore } from './storage';

type Api = ReturnType<typeof createApi>;

/** Результат wallet signIn: signature и signedMessage — base64-строки, как их отдал кошелёк. */
export type WalletSignInResult = { account: { address: string; addressBase64: string }; signature: string; signedMessage: string };

type WalletUiSignIn = { account: { address: string; addressBase64: string }; signature: Uint8Array; signedMessage: Uint8Array };

// ponytail: wallet-ui 4.4.2 отдаёт signature/signed_message как TextEncoder(base64-строки), а не как сырые байты;
// декодируем обратно в исходную base64. Убрать при обновлении wallet-ui, если формат исправят.
export const fromWalletUi = (r: WalletUiSignIn): WalletSignInResult => ({
  account: r.account,
  signature: new TextDecoder().decode(r.signature),
  signedMessage: new TextDecoder().decode(r.signedMessage),
});

let installing: Promise<void> | undefined;

/** Single-flight: MainActivity и шторка (два AppProviders в одном рантайме) делают один authInstall; promise сбрасывается по завершении. */
export function ensureInstall(api: Api, store: TokenStore, appVersion: string): Promise<void> {
  installing ??= (async () => {
    if (await store.get(INSTALL_TOKEN_KEY)) {
      void store.sync?.().catch(() => {}); // токен уже есть: натив мог остаться пустым; не блокируем resolve шторки
      return;
    }
    await api('authInstall', { body: { platform: 'android', appVersion } });
  })().finally(() => { installing = undefined; });
  return installing;
}

type Push = { getToken: () => Promise<string>; addTokenListener: (cb: (token: string) => void) => unknown };
type DevicePrefs = Pick<z.infer<typeof DeviceRequest>, 'locale' | 'sensitivity'>;

let device: { prefs: DevicePrefs; token: string; ok: boolean; send: () => Promise<void> } | undefined;

/** Регистрация устройства (POST /v1/devices, §5.2): подписка и getToken один раз на рантайм (MainActivity и шторка делят JS), повтор при новом токене.
 *  Пустой токен или отказ getToken (FCM выключен, A-18) — запрос не уходит, без ошибки. Нужен installToken → вызывать после ensureInstall.
 *  Неудачная отправка повторяется при следующем вызове (каждое монтирование AppProviders); после успеха вызов — no-op. */
export async function ensureDevice(api: Api, push: Push, appVersion: string, sensitivity: DevicePrefs['sensitivity'] = 'normal'): Promise<void> {
  if (device) {
    if (!device.ok) await device.send();
    return;
  }
  const d = (device = {
    prefs: { locale: lang, sensitivity } satisfies DevicePrefs, // локаль фиксируется на старте (A-14), чувствительность — из Настроек
    token: '',
    ok: false as boolean,
    send: async () => {
      if (!d.token) return;
      d.ok = await api('devices', { body: { fcmToken: d.token, ...d.prefs, appVersion } }).then(() => true, () => false);
    },
  });
  push.addTokenListener((token) => { d.token = token; void d.send(); });
  const t = await push.getToken().catch(() => '');
  if (!d.token && t) { d.token = t; await d.send(); } // токен из listener, пришедший раньше, не перетираем
}

/** Смена локали/чувствительности → повторная регистрация (no-op до ensureDevice или без токена). */
export async function setDevicePrefs(p: Partial<DevicePrefs>): Promise<void> {
  if (!device) return;
  Object.assign(device.prefs, p);
  await device.send();
}

/** Только для тестов. */
export const resetDevice = () => { device = undefined; };

/** challenge → signIn в кошельке → verify; JWT и refresh сохраняет клиент. */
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

