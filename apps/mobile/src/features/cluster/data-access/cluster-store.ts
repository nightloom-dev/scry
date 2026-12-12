import { atom, computed } from 'nanostores'
import { createSolanaDevnet, createSolanaMainnet } from '@wallet-ui/react-native-kit'
import type { SolanaClusterId } from '@wallet-ui/react-native-kit'

import type { SyncCache } from '@/features/cluster/data-access/sync-cache'
import { MAINNET_RPC_URL } from '@/features/cluster/data-access/mainnet-rpc'

export interface AppCluster {
  id: SolanaClusterId
  label: string
  url: string
}

export interface ClusterStoreContext {
  cache: SyncCache<unknown>
}

const DEFAULT_CLUSTER_ID = 'solana:devnet' as SolanaClusterId

// §3.4: только devnet и mainnet.
export const DEFAULT_CLUSTERS: AppCluster[] = [
  { id: DEFAULT_CLUSTER_ID, label: 'Devnet', url: 'https://api.devnet.solana.com' },
  { id: 'solana:mainnet' as SolanaClusterId, label: 'Mainnet', url: MAINNET_RPC_URL },
]

function createSolanaCluster(cluster: AppCluster) {
  return cluster.id === 'solana:mainnet'
    ? createSolanaMainnet({ label: cluster.label, url: cluster.url })
    : createSolanaDevnet({ label: cluster.label, url: cluster.url })
}

function readClusterId(value: unknown): SolanaClusterId {
  const id = typeof value === 'string' ? value : (value as { clusterId?: string } | null)?.clusterId
  return DEFAULT_CLUSTERS.find((c) => c.id === id)?.id ?? DEFAULT_CLUSTER_ID
}

export function createClusterStore({ cache }: ClusterStoreContext) {
  const $clusterId = atom(readClusterId(cache.get()))
  const $clusters = atom(DEFAULT_CLUSTERS)
  const $cluster = computed($clusterId, (id) =>
    createSolanaCluster(DEFAULT_CLUSTERS.find((c) => c.id === id) ?? DEFAULT_CLUSTERS[0]!),
  )

  function setCluster(clusterId: SolanaClusterId) {
    cache.set({ clusterId })
    $clusterId.set(clusterId)
  }

  return { $cluster, $clusterId, $clusters, setCluster }
}

export type ClusterStore = ReturnType<typeof createClusterStore>
