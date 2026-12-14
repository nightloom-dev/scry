import { INSTALL_HEADER, RPC_PATH, type Cluster } from '@scry/shared';
import { INSTALL_TOKEN_KEY, apiEnv } from './client';
import type { TokenStore } from './storage';

/** Server RPC proxy URL (the Helius key lives only there); undefined without an API URL or in the mock (public RPC). */
export const rpcProxyUrl = (cluster: Cluster, { baseUrl, mock } = apiEnv) => (baseUrl && !mock ? baseUrl.replace(/\/$/, '') + RPC_PATH.replace(':cluster', cluster) : undefined);

/** Kit JSON-RPC transport with the installToken from storage. */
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
