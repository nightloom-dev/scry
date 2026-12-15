import { useAppCluster } from './cluster-provider'
import { netOfClusterId } from '@/features/cluster/util/net-of'

/** API cluster (`devnet` | `mainnet`) for the app's selected network. */
export function useNet(): 'devnet' | 'mainnet' {
  return netOfClusterId(useAppCluster().cluster.id)
}
