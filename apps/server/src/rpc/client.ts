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

/** Server-side RPC per cluster: Helius when keyed, the public endpoint otherwise. */
export function createClusterRpc(cfg: Pick<Config, 'SOLANA_RPC_URL' | 'HELIUS_API_KEY' | 'HELIUS_MAINNET_URL' | 'HELIUS_DEVNET_URL'>): (cluster: Cluster) => Rpc {
  const cache = new Map<Cluster, Rpc>();
  return (cluster) => {
    let rpc = cache.get(cluster);
    if (!rpc) cache.set(cluster, (rpc = createSolanaRpc((cluster === 'mainnet' ? cfg.SOLANA_RPC_URL : undefined) ?? heliusUrl(cfg, cluster) ?? PUBLIC_URL[cluster])));
    return rpc;
  };
}

/** Time budget of one server-side RPC call (tx/confirm, SKR); a timeout answers 502 rpc_unavailable. */
export const RPC_BUDGET_MS = 8_000;

/** Runs an RPC call with a time budget; a timeout rejects with a `TimeoutError`. */
export const timedRpc = <T>(call: { send(): Promise<T> }, ms: number): Promise<T> =>
  within(call.send(), ms, () => Object.assign(new Error('rpc timeout'), { name: 'TimeoutError' }));
