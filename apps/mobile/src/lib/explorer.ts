import type { Cluster } from '@scry/shared'

// No wallet SDK (ADR-0014): same URL that getExplorerUrl builds.
const url = (path: string, cluster: Cluster) => `https://explorer.solana.com${path}${cluster === 'devnet' ? '?cluster=devnet' : ''}`

/** Explorer: devnet -> ?cluster=devnet, mainnet without the parameter. */
export const explorerTxUrl = (sig: string, cluster: Cluster) => url(`/tx/${sig}`, cluster)
export const explorerAddressUrl = (address: string, cluster: Cluster) => url(`/address/${address}`, cluster)
