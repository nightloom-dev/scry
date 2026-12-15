/** Wallet cluster id (`solana:mainnet`/`solana:devnet`) -> API cluster. The only place this mapping lives. */
export const netOfClusterId = (id: string): 'devnet' | 'mainnet' => (id === 'solana:mainnet' ? 'mainnet' : 'devnet')
