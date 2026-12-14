import { createClient, createSolanaRpcFromTransport, extendClient, type RpcTransport } from '@solana/kit'
import { solanaRpcConnection } from '@solana/kit-plugin-rpc'
import type { SolanaCluster } from '@wallet-ui/react-native-kit'

import { netOfClusterId } from '@/features/cluster/util/net-of'
import { proxyTransport, rpcProxyUrl } from '@/lib/api/rpc'
import { secureTokenStore } from '@/lib/api/secure-store'

/** RPC through the server proxy when EXPO_PUBLIC_API_URL is set; otherwise undefined (the cluster's public URL). */
export function createClusterRpc(cluster: Pick<SolanaCluster, 'id'>) {
  const proxy = rpcProxyUrl(netOfClusterId(cluster.id))
  return proxy ? createSolanaRpcFromTransport(proxyTransport(proxy, secureTokenStore) as RpcTransport) : undefined
}

export function createSolanaClient(cluster: SolanaCluster) {
  const client = createClient().use(solanaRpcConnection({ rpcSubscriptionsUrl: cluster.urlWs, rpcUrl: cluster.url }))
  const rpc = createClusterRpc(cluster)
  return rpc ? client.use((c) => extendClient(c, { rpc })) : client
}

export type SolanaClient = ReturnType<typeof createSolanaClient>
