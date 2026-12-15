import { describe, expect, it } from 'vitest'

import { markerLeft, tickCount } from './score-strip'

describe('score tick strip', () => {
  it('one tick per 6 px', () => {
    expect(tickCount(0)).toBe(0)
    expect(tickCount(12)).toBe(2)
    expect(tickCount(13)).toBe(3)
  })
  it('marker is centered at score% and clamped at the edges', () => {
    expect(markerLeft(58, 200)).toBeCloseTo(115)
    expect(markerLeft(0, 200)).toBe(-1)
    expect(markerLeft(150, 200)).toBe(199)
    expect(markerLeft(-5, 200)).toBe(-1)
  })
})
