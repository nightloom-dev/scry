import { appStorage } from '@/lib/storage'
import { createClusterStore, type ClusterStore } from '@/features/cluster/data-access/cluster-store'
import { createMmkvCache } from '@/features/cluster/data-access/mmkv-cache'

export const APP_CLUSTER_STORAGE_KEY = 'wallet-ui:cluster'


export interface ClusterProviderConfig {
  store: ClusterStore
}

export function createClusterProps(): ClusterProviderConfig {
  const store = createClusterStore({
    cache: createMmkvCache({ storage: appStorage, storageKey: APP_CLUSTER_STORAGE_KEY }),
  })
  return { store }
}
