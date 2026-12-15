import { describe, expect, it } from 'vitest'

import { ageSec, tickMs } from './updated-note'

describe('updated-note', () => {
  it('age in seconds, never below zero', () => {
    expect(ageSec('2026-12-14T10:00:00Z', Date.parse('2026-12-14T10:00:03.900Z'))).toBe(3)
    expect(ageSec('2026-12-14T10:00:05Z', Date.parse('2026-12-14T10:00:00Z'))).toBe(0)
  })
  it('refresh period: 1 s under a minute, then 30 s', () => {
    expect(tickMs(0)).toBe(1000)
    expect(tickMs(59)).toBe(1000)
    expect(tickMs(60)).toBe(30_000)
  })
})
