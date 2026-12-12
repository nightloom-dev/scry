import { describe, expect, it } from 'vitest'

import { shouldReauth } from './should-reauth'

describe('shouldReauth', () => {
  it('only on net change with a connected wallet', () => {
    expect(shouldReauth('devnet', 'mainnet', true)).toBe(true)
    expect(shouldReauth('devnet', 'mainnet', false)).toBe(false)
    expect(shouldReauth('devnet', 'devnet', true)).toBe(false)
  })
})
