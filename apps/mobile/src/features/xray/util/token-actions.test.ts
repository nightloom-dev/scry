import { describe, expect, it } from 'vitest'
import { actionLayout } from './token-actions'

const o = { canTrade: true, guardSupported: true, hasOriginal: false }

describe('actionLayout', () => {
  it('DANGER without an original: Close is primary, the "Buy anyway" text button opens Buy + Arm', () => {
    expect(actionLayout('DANGER', o)).toEqual({ buy: [{ kind: 'buy_arm', style: 'text' }], close: true, devnetNote: false, hold: false, original: null })
  })
  it('DANGER clone with an original: the jump to the original is primary, no Close needed', () => {
    expect(actionLayout('DANGER', { ...o, hasOriginal: true })).toMatchObject({ close: false, original: 'primary' })
  })
  it('DANGER without Escape Hatch: "Buy anyway" is a plain Buy; without onTrade there is no buy', () => {
    expect(actionLayout('DANGER', { ...o, guardSupported: false }).buy).toEqual([{ kind: 'buy', style: 'text' }])
    expect(actionLayout('DANGER', { ...o, canTrade: false }).buy).toEqual([])
  })
  it('CAUTION: both buys are secondary with no primary; for a clone the original is secondary', () => {
    expect(actionLayout('CAUTION', o)).toEqual({ buy: [{ kind: 'buy', style: 'secondary' }, { kind: 'buy_arm', style: 'secondary' }], close: false, devnetNote: false, hold: false, original: null })
    expect(actionLayout('CAUTION', { ...o, hasOriginal: true }).original).toBe('secondary')
  })
  it('CLEAN: Buy + Arm is primary; without Escape Hatch the primary is Buy', () => {
    expect(actionLayout('CLEAN', o).buy).toContainEqual({ kind: 'buy_arm', style: 'primary' })
    expect(actionLayout('CLEAN', { ...o, guardSupported: false })).toMatchObject({ buy: [{ kind: 'buy', style: 'primary' }] })
  })
  it('devnet: no Buy at all, the note and Rug Drill action instead, for every level', () => {
    for (const level of ['CLEAN', 'CAUTION', 'DANGER'] as const) {
      expect(actionLayout(level, { ...o, net: 'devnet' })).toMatchObject({ buy: [], devnetNote: true })
    }
    expect(actionLayout('DANGER', { ...o, net: 'devnet' }).close).toBe(true)
    expect(actionLayout('CLEAN', { ...o, hasOriginal: true, net: 'devnet' }).original).toBe('secondary')
  })
  it('mainnet: no Arm anywhere, DANGER Buy anyway is a plain buy', () => {
    expect(actionLayout('CLEAN', { ...o, net: 'mainnet' }).buy).toEqual([{ kind: 'buy', style: 'primary' }])
    expect(actionLayout('DANGER', { ...o, net: 'mainnet' }).buy).toEqual([{ kind: 'buy', style: 'text' }])
  })
  it('mainnet keeps Buy; devnet without canTrade shows nothing extra', () => {
    expect(actionLayout('CLEAN', { ...o, net: 'mainnet' })).toMatchObject({ devnetNote: false })
    expect(actionLayout('CLEAN', { ...o, net: 'mainnet' }).buy.length).toBeGreaterThan(0)
    expect(actionLayout('CLEAN', { ...o, canTrade: false, net: 'devnet' })).toMatchObject({ buy: [], devnetNote: false })
  })
  it('provisional: every fast level gets the same neutral layout with Buy held, so nothing flips when deep lands', () => {
    const neutral = actionLayout('CAUTION', { ...o, provisional: true })
    expect(neutral).toEqual({ buy: [{ kind: 'buy', style: 'secondary' }, { kind: 'buy_arm', style: 'secondary' }], close: false, devnetNote: false, hold: true, original: null })
    for (const level of ['CLEAN', 'DANGER'] as const) expect(actionLayout(level, { ...o, provisional: true })).toEqual(neutral)
    expect(actionLayout('DANGER', { ...o, hasOriginal: true, provisional: true })).toMatchObject({ close: false, original: 'secondary' })
  })
  it('not provisional (deep arrived or failed): the layout follows the level and Buy is enabled', () => {
    expect(actionLayout('DANGER', o)).toMatchObject({ hold: false, close: true })
    expect(actionLayout('CLEAN', o)).toMatchObject({ hold: false })
  })
  it('provisional without anything to hold shows no hold', () => {
    expect(actionLayout('CLEAN', { ...o, canTrade: false, provisional: true }).hold).toBe(false)
    expect(actionLayout('CLEAN', { ...o, net: 'devnet', provisional: true }).hold).toBe(false)
  })
})
