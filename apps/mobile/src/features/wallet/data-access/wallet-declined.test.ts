import { describe, expect, it } from 'vitest'

import { isDeclined, setDeclined, subscribeDeclined } from './wallet-declined'

describe('wallet-declined', () => {
  it('shared by all consumers: one sets it, all see it; repeating the same value emits no event', () => {
    let calls = 0
    const off = subscribeDeclined(() => calls++)
    expect(isDeclined()).toBe(false)
    setDeclined(true)
    setDeclined(true)
    expect(isDeclined()).toBe(true)
    expect(calls).toBe(1)
    setDeclined(false) // reset at the start of connect
    expect(isDeclined()).toBe(false)
    expect(calls).toBe(2)
    off()
    setDeclined(true)
    expect(calls).toBe(2)
    setDeclined(false)
  })
})
