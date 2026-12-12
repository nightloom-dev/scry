import { describe, expect, it } from 'vitest'

import { isBusy, withBusy } from './busy-store'

const gate = () => {
  let open!: () => void
  const p = new Promise<void>((r) => (open = r))
  return { p, open }
}

describe('busy-store', () => {
  it('shared: operation started by one consumer is visible to any other', async () => {
    const g = gate()
    const run = withBusy(() => g.p) // reauth в корне
    expect(isBusy()).toBe(true) // Disconnect/Connect в настройках видят busy и disabled
    g.open()
    await run
    expect(isBusy()).toBe(false)
  })

  it('parallel operations: busy until the last one ends', async () => {
    const a = gate()
    const b = gate()
    const ra = withBusy(() => a.p)
    const rb = withBusy(() => b.p)
    a.open()
    await ra
    expect(isBusy()).toBe(true)
    b.open()
    await rb
    expect(isBusy()).toBe(false)
  })

  it('nested operation does not reset busy early', async () => {
    await withBusy(async () => {
      await withBusy(async () => {})
      expect(isBusy()).toBe(true)
    })
    expect(isBusy()).toBe(false)
  })

  it('error in operation clears busy and propagates', async () => {
    await expect(withBusy(() => Promise.reject(new Error('x')))).rejects.toThrow('x')
    expect(isBusy()).toBe(false)
  })
})
