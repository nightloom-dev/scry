import { INSTALL_HEADER, RPC_PATH, type Cluster } from '@scry/shared';
import { INSTALL_TOKEN_KEY, apiEnv } from './client';
import type { TokenStore } from './storage';

/** Адрес RPC-прокси сервера (ключ Helius только там, §3.3); без API URL или в моке — undefined (публичный RPC). */
export const rpcProxyUrl = (cluster: Cluster, { baseUrl, mock } = apiEnv) => (baseUrl && !mock ? baseUrl.replace(/\/$/, '') + RPC_PATH.replace(':cluster', cluster) : undefined);

/** JSON-RPC транспорт kit с installToken из хранилища. */
export const proxyTransport =
  (url: string, store: TokenStore, f: typeof fetch = fetch) =>
  async ({ payload, signal }: { payload: unknown; signal?: AbortSignal }) => {
    const install = await store.get(INSTALL_TOKEN_KEY);
    const res = await f(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(install ? { [INSTALL_HEADER]: install } : {}) },
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok) throw new Error(`RPC proxy HTTP ${res.status}`);
    return res.json();
  };
