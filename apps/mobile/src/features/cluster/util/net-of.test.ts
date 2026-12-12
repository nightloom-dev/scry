import { describe, expect, it } from 'vitest'
import { netOfClusterId } from './net-of'

describe('netOfClusterId', () => {
  it('mainnet и всё остальное -> devnet', () => {
    expect([netOfClusterId('solana:mainnet'), netOfClusterId('solana:devnet'), netOfClusterId('x')]).toEqual(['mainnet', 'devnet', 'devnet'])
  })
})
