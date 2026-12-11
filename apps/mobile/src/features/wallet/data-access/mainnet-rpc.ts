import { createSolanaRpc } from '@solana/kit'

import { createClusterRpc } from '@/features/cluster/data-access/create-solana-client'

// Публичный RPC без прокси (мок/офлайн).
export const MAINNET_RPC_URL = 'https://api.mainnet-beta.solana.com'

// .skr domains and Seeker Genesis Tokens live on mainnet no matter which cluster the app targets.
export const mainnetRpc = createClusterRpc({ id: 'solana:mainnet' as never }) ?? createSolanaRpc(MAINNET_RPC_URL)
