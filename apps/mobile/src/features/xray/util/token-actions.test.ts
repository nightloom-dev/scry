import { describe, expect, it } from 'vitest'
import { actionLayout } from './token-actions'

const o = { canTrade: true, guardSupported: true, hasOriginal: false }

describe('actionLayout', () => {
  it('DANGER без оригинала: главная Close, «Buy anyway» текстом открывает Buy + Arm', () => {
    expect(actionLayout('DANGER', o)).toEqual({ buy: [{ kind: 'buy_arm', style: 'text' }], close: true, devnetNote: false, original: null })
  })
  it('DANGER клон с оригиналом: главная — переход к оригиналу, Close не нужен', () => {
    expect(actionLayout('DANGER', { ...o, hasOriginal: true })).toMatchObject({ close: false, original: 'primary' })
  })
  it('DANGER без Escape Hatch: «Buy anyway» — обычный Buy; без onTrade покупки нет', () => {
    expect(actionLayout('DANGER', { ...o, guardSupported: false }).buy).toEqual([{ kind: 'buy', style: 'text' }])
    expect(actionLayout('DANGER', { ...o, canTrade: false }).buy).toEqual([])
  })
  it('CAUTION: обе покупки вторичные, главной нет; клон — оригинал вторичный', () => {
    expect(actionLayout('CAUTION', o)).toEqual({ buy: [{ kind: 'buy', style: 'secondary' }, { kind: 'buy_arm', style: 'secondary' }], close: false, devnetNote: false, original: null })
    expect(actionLayout('CAUTION', { ...o, hasOriginal: true }).original).toBe('secondary')
  })
  it('CLEAN: Buy + Arm главная; без Escape Hatch главная — Buy', () => {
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
})
