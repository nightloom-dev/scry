import { describe, expect, it } from 'vitest'

import { explorerAddressUrl, explorerTxUrl } from './explorer'

describe('explorer urls', () => {
  it('адрес: devnet с параметром, mainnet без', () => {
    expect(explorerAddressUrl('Addr1', 'devnet')).toBe('https://explorer.solana.com/address/Addr1?cluster=devnet')
    expect(explorerAddressUrl('Addr1', 'mainnet')).toBe('https://explorer.solana.com/address/Addr1')
  })
  it('tx', () => expect(explorerTxUrl('S', 'devnet')).toBe('https://explorer.solana.com/tx/S?cluster=devnet'))
})
