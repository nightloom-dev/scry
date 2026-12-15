import { describe, expect, it, vi } from 'vitest'

describe('splash-state', () => {
  it('hiding notifies subscribers once; an unsubscribed one is not notified', async () => {
    vi.resetModules()
    const m = await import('./splash-state')
    const a = vi.fn()
    const b = vi.fn()
    m.subscribeSplash(a)
    m.subscribeSplash(b)()
    expect(m.isSplashHidden()).toBe(false)
    m.markSplashHidden()
    m.markSplashHidden()
    expect(m.isSplashHidden()).toBe(true)
    expect(a).toHaveBeenCalledOnce()
    expect(b).not.toHaveBeenCalled()
  })
})
