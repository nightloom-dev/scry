import { useAppCluster } from './cluster-provider'

/** Кластер API (`devnet` | `mainnet`) по выбранной сети приложения. */
export function useNet(): 'devnet' | 'mainnet' {
  return useAppCluster().cluster.id === 'solana:mainnet' ? 'mainnet' : 'devnet'
}
