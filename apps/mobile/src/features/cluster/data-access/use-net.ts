import { useAppCluster } from './cluster-provider'
import { netOfClusterId } from '@/features/cluster/util/net-of'

/** Кластер API (`devnet` | `mainnet`) по выбранной сети приложения. */
export function useNet(): 'devnet' | 'mainnet' {
  return netOfClusterId(useAppCluster().cluster.id)
}
