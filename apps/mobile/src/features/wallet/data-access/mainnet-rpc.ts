import { createSolanaRpc } from '@solana/kit'

// ponytail: публичный RPC; переход на прокси сервера — scry-0ow.11.
export const MAINNET_RPC_URL = 'https://api.mainnet-beta.solana.com'

// .skr domains and Seeker Genesis Tokens live on mainnet no matter which cluster the app targets.
export const mainnetRpc = createSolanaRpc(MAINNET_RPC_URL)
