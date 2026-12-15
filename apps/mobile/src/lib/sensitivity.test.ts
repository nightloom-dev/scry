import { beforeEach, describe, expect, it, vi } from 'vitest'

const mem = new Map<string, string>()
vi.mock('./storage', () => ({ appStorage: { getString: (k: string) => mem.get(k), set: (k: string, v: string) => void mem.set(k, v) } }))

import { getSensitivity, parseSensitivity, setSensitivity } from './sensitivity'

describe('sensitivity', () => {
  beforeEach(() => mem.clear())
  it('garbage and empty -> normal', () => {
    expect(parseSensitivity(undefined)).toBe('normal')
    expect(parseSensitivity('loud')).toBe('normal')
    expect(parseSensitivity('combat')).toBe('combat')
  })
  it('set -> get', () => {
    setSensitivity('quiet')
    expect(getSensitivity()).toBe('quiet')
  })
})
