import { extractEntities } from '@scry/shared'
import { describe, expect, it } from 'vitest'

import { formatPostTime, parseManualPostTime, parsePostTime, postTimeCandidates } from './post-time'

const now = new Date(2026, 11, 11, 15, 0, 0)
const at = (...a: [number, number, number, number, number]) => new Date(...a).toISOString()

describe('parsePostTime', () => {
  it('parses relative times and "yesterday"', () => {
    expect(parsePostTime('2h', now)).toBe(at(2026, 11, 11, 13, 0))
    expect(parsePostTime('30 min', now)).toBe(at(2026, 11, 11, 14, 30))
    expect(parsePostTime('yesterday', now)).toBe(at(2026, 11, 10, 15, 0))
  })
  it('HH:MM means today, or yesterday if that time is still in the future', () => {
    expect(parsePostTime('12:41', now)).toBe(at(2026, 11, 11, 12, 41))
    expect(parsePostTime('16:00', now)).toBe(at(2026, 11, 10, 16, 0))
  })
  it('returns null for garbage and impossible times', () => {
    expect(parsePostTime('abc', now)).toBeNull()
    expect(parsePostTime('23:75', now)).toBeNull()
    expect(parsePostTime('25:00', now)).toBeNull()
  })
})

describe('postTimeCandidates', () => {
  it('keeps order of appearance and drops duplicates', () => {
    expect(postTimeCandidates(extractEntities('posted 2h ago, also 12:41, 2h'), now)).toEqual([at(2026, 11, 11, 13, 0), at(2026, 11, 11, 12, 41)])
    expect(postTimeCandidates(extractEntities('no time here'), now)).toEqual([])
  })
})

describe('parseManualPostTime', () => {
  it('accepts the supported formats', () => {
    expect(parseManualPostTime(' 12:41 ', now)).toBe(at(2026, 11, 11, 12, 41))
    expect(parseManualPostTime('2026-12-11 09:05', now)).toBe(at(2026, 11, 11, 9, 5))
  })
  it('returns null for future, overflowing and garbage input', () => {
    for (const bad of ['2026-12-12 09:05', '2026-13-45 99:99', '2026-02-31 10:00', '2026-12-10 25:00', '2026-00-10 10:00', '23:75', 'soon'])
      expect(parseManualPostTime(bad, now), bad).toBeNull()
  })
})

describe('formatPostTime', () => {
  it('formats short, without seconds', () => {
    expect(formatPostTime(at(2026, 11, 11, 14, 30), now)).toBe('30m ago')
    expect(formatPostTime(at(2026, 11, 11, 13, 0), now)).toBe('2h ago')
    expect(formatPostTime(at(2026, 11, 11, 3, 0), now)).toMatch(/today/)
  })
  it('handles the boundaries', () => {
    const ago = (s: number) => formatPostTime(new Date(now.getTime() - s * 1000).toISOString(), now)
    expect([ago(0), ago(59), ago(60), ago(59 * 60), ago(3600), ago(359 * 60)]).toEqual(['0s ago', '59s ago', '1m ago', '59m ago', '1h ago', '5h ago'])
    expect(ago(360 * 60)).toMatch(/today/)
    expect(formatPostTime(at(2026, 11, 9, 3, 0), now)).not.toMatch(/ago|today/)
  })
})
