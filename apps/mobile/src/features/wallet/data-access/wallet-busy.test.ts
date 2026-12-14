import { describe, expect, it } from 'vitest'

import { isBusy, subscribe, withBusy } from './wallet-busy'

const gate = () => {
  let open!: () => void
  const p = new Promise<void>((r) => (open = r))
  return { p, open }
}

describe('wallet-busy', () => {
  it('shared: operation started by one consumer is visible to any other', async () => {
    const g = gate()
    const run = withBusy(() => g.p) // reauth at the root
    expect(isBusy()).toBe(true) // Disconnect/Connect in settings see busy and are disabled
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

describe('wallet-busy subscribers', () => {
  it('every subscriber is notified on start and end and reads the shared state', async () => {
    const seen: boolean[][] = [[], []]
    const unsub = [0, 1].map((i) => subscribe(() => seen[i].push(isBusy())))
    const g = gate()
    const run = withBusy(() => g.p)
    g.open()
    await run
    unsub.forEach((u) => u())
    expect(seen).toEqual([[true, false], [true, false]])
  })

  it('nested: notified per transition, busy stays true until the outer ends; error also notifies', async () => {
    const seen: boolean[] = []
    const unsub = subscribe(() => seen.push(isBusy()))
    await withBusy(async () => {
      await withBusy(async () => {})
    })
    await withBusy(() => Promise.reject(new Error('x'))).catch(() => {})
    unsub()
    expect(seen).toEqual([true, true, true, false, true, false])
  })

  it('unsubscribed listener is not notified', async () => {
    let n = 0
    subscribe(() => n++)()
    await withBusy(async () => {})
    expect(n).toBe(0)
  })
})
