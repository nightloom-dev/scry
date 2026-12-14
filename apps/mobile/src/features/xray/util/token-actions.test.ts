import { describe, expect, it } from 'vitest'
import { actionLayout } from './token-actions'

const o = { canTrade: true, guardSupported: true, hasOriginal: false }

describe('actionLayout', () => {
  it('DANGER без оригинала: главная Close, «Buy anyway» текстом открывает Buy + Arm', () => {
    expect(actionLayout('DANGER', o)).toEqual({ buy: [{ kind: 'buy_arm', style: 'text' }], close: true, original: null, primary: 'close' })
  })
  it('DANGER клон с оригиналом: главная — переход к оригиналу, Close не нужен', () => {
    expect(actionLayout('DANGER', { ...o, hasOriginal: true })).toMatchObject({ close: false, original: 'primary', primary: 'original' })
  })
  it('DANGER без Escape Hatch: «Buy anyway» — обычный Buy; без onTrade покупки нет', () => {
    expect(actionLayout('DANGER', { ...o, guardSupported: false }).buy).toEqual([{ kind: 'buy', style: 'text' }])
    expect(actionLayout('DANGER', { ...o, canTrade: false }).buy).toEqual([])
  })
  it('CAUTION: обе покупки вторичные, главной нет; клон — оригинал вторичный', () => {
    expect(actionLayout('CAUTION', o)).toEqual({ buy: [{ kind: 'buy', style: 'secondary' }, { kind: 'buy_arm', style: 'secondary' }], close: false, original: null, primary: null })
    expect(actionLayout('CAUTION', { ...o, hasOriginal: true }).original).toBe('secondary')
  })
  it('CLEAN: Buy + Arm главная; без Escape Hatch главная — Buy', () => {
    expect(actionLayout('CLEAN', o).primary).toBe('buy_arm')
    expect(actionLayout('CLEAN', { ...o, guardSupported: false })).toMatchObject({ buy: [{ kind: 'buy', style: 'primary' }], primary: 'buy' })
  })
})
