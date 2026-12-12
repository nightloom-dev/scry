import type { Cluster } from '@scry/shared';
import { createSolanaRpc } from '@solana/kit';
import type { Config } from '../config.js';
import { within } from '../api/errors.js';
import { heliusUrl } from './routes.js';

export type Rpc = ReturnType<typeof createSolanaRpc>;

const PUBLIC_URL: Record<Cluster, string> = {
  mainnet: 'https://api.mainnet-beta.solana.com',
  devnet: 'https://api.devnet.solana.com',
};

type UrlCfg = Pick<Config, 'SOLANA_RPC_URL' | 'HELIUS_API_KEY' | 'HELIUS_MAINNET_URL' | 'HELIUS_DEVNET_URL'>;

/** HTTP URL of the server-side RPC of a cluster: Helius when keyed, the public endpoint otherwise (carries the key: never log it). */
export const clusterUrl = (cfg: UrlCfg, cluster: Cluster): string => (cluster === 'mainnet' ? cfg.SOLANA_RPC_URL : undefined) ?? heliusUrl(cfg, cluster) ?? PUBLIC_URL[cluster];
/** WebSocket URL of the same endpoint (Solana serves pubsub on the same host and path). */
export const clusterWsUrl = (cfg: UrlCfg, cluster: Cluster): string => clusterUrl(cfg, cluster).replace(/^http/, 'ws');

/** Server-side RPC per cluster. */
export function createClusterRpc(cfg: UrlCfg): (cluster: Cluster) => Rpc {
  const cache = new Map<Cluster, Rpc>();
  return (cluster) => {
    let rpc = cache.get(cluster);
    if (!rpc) cache.set(cluster, (rpc = createSolanaRpc(clusterUrl(cfg, cluster))));
    return rpc;
  };
}

/** Time budget of one server-side RPC call (tx/confirm, SKR); a timeout answers 502 rpc_unavailable. */
export const RPC_BUDGET_MS = 8_000;

/** Runs an RPC call with a time budget; a timeout rejects with a `TimeoutError`. */
export const timedRpc = <T>(call: { send(): Promise<T> }, ms: number): Promise<T> =>
  within(call.send(), ms, () => Object.assign(new Error('rpc timeout'), { name: 'TimeoutError' }));
