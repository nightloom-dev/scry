import { describe, expect, it } from 'vitest'

import { explorerAddressUrl, explorerTxUrl } from './explorer'

describe('explorer urls', () => {
  it('address: devnet with the parameter, mainnet without', () => {
    expect(explorerAddressUrl('Addr1', 'devnet')).toBe('https://explorer.solana.com/address/Addr1?cluster=devnet')
    expect(explorerAddressUrl('Addr1', 'mainnet')).toBe('https://explorer.solana.com/address/Addr1')
  })
  it('tx: devnet with cluster, mainnet without', () => {
    expect(explorerTxUrl('S', 'devnet')).toBe('https://explorer.solana.com/tx/S?cluster=devnet')
    expect(explorerTxUrl('S', 'mainnet')).toBe('https://explorer.solana.com/tx/S')
  })
})
