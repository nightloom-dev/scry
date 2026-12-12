import { describe, expect, it } from 'vitest'

import { markerLeft, tickCount } from './score-strip'

describe('полоса засечек', () => {
  it('засечка на каждые 6 px', () => {
    expect(tickCount(0)).toBe(0)
    expect(tickCount(12)).toBe(2)
    expect(tickCount(13)).toBe(3)
  })
  it('маркер по центру на score%, у краёв прижат', () => {
    expect(markerLeft(58, 200)).toBeCloseTo(115)
    expect(markerLeft(0, 200)).toBe(-1)
    expect(markerLeft(150, 200)).toBe(199)
    expect(markerLeft(-5, 200)).toBe(-1)
  })
})
