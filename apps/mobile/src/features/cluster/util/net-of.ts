/** id кластера кошелька (`solana:mainnet`/`solana:devnet`) -> кластер API. Единственное место сопоставления. */
export const netOfClusterId = (id: string): 'devnet' | 'mainnet' => (id === 'solana:mainnet' ? 'mainnet' : 'devnet')
