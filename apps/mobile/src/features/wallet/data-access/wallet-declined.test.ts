import { describe, expect, it } from 'vitest'

import { isDeclined, setDeclined, subscribeDeclined } from './wallet-declined'

describe('wallet-declined', () => {
  it('общий для всех потребителей: выставил один — видят все; повтор значения не шлёт события', () => {
    let calls = 0
    const off = subscribeDeclined(() => calls++)
    expect(isDeclined()).toBe(false)
    setDeclined(true)
    setDeclined(true)
    expect(isDeclined()).toBe(true)
    expect(calls).toBe(1)
    setDeclined(false) // сброс в начале connect
    expect(isDeclined()).toBe(false)
    expect(calls).toBe(2)
    off()
    setDeclined(true)
    expect(calls).toBe(2)
    setDeclined(false)
  })
})
