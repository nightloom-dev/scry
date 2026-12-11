import { createClient, createSolanaRpcFromTransport, type RpcTransport } from '@solana/kit'
import { rpcConnection, solanaRpcConnection } from '@solana/kit-plugin-rpc'
import type { SolanaCluster } from '@wallet-ui/react-native-kit'

import { proxyTransport, rpcProxyUrl } from '@/lib/api/rpc'
import { secureTokenStore } from '@/lib/api/secure-store'

/** RPC через прокси сервера, если задан EXPO_PUBLIC_API_URL; иначе undefined (публичный URL кластера). */
export function createClusterRpc(cluster: Pick<SolanaCluster, 'id'>) {
  const proxy = rpcProxyUrl(cluster.id === 'solana:mainnet' ? 'mainnet' : 'devnet')
  return proxy ? createSolanaRpcFromTransport(proxyTransport(proxy, secureTokenStore) as RpcTransport) : undefined
}

export function createSolanaClient(cluster: SolanaCluster) {
  const client = createClient().use(solanaRpcConnection({ rpcSubscriptionsUrl: cluster.urlWs, rpcUrl: cluster.url }))
  const rpc = createClusterRpc(cluster)
  return rpc ? client.use(rpcConnection(rpc)) : client
}

export type SolanaClient = ReturnType<typeof createSolanaClient>
