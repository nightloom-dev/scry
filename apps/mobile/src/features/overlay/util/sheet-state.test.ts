import { describe, expect, it } from 'vitest'

import { pendingLabel, revealOpacity, sheetKind, sourceHeader } from './sheet-state'

const target = { kind: 'token', mint: 'M', symbol: null, name: null } as const
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

describe('sheetKind', () => {
  const base = { hasFrame: false, payload: { text: 'x' } }
  it('скелет с первого кадра, пока payload или ответ не пришли', () => {
    expect(sheetKind({ ...base, payload: undefined })).toBe('loading')
    expect(sheetKind(base)).toBe('loading')
  })
  it('картинка → распознавание', () => {
    expect(sheetKind({ ...base, payload: { imageUri: 'file:///a.png' } })).toBe('ocr')
  })
  it('решения resolve', () => {
    expect(sheetKind({ ...base, decision: { kind: 'open', target } })).toBe('result')
    expect(sheetKind({ ...base, decision: { kind: 'choose', targets: [target, target] } })).toBe('choose')
    expect(sheetKind({ ...base, decision: { kind: 'choose', targets: [target], hint: { key: 'resolve.transaction', params: {} } } })).toBe('tx')
    expect(sheetKind({ ...base, decision: { kind: 'empty' } })).toBe('empty')
    expect(sheetKind({ ...base, decision: { kind: 'empty', hint: { key: 'resolve.ticker_not_found', params: {} } } })).toBe('notfound')
    expect(sheetKind({ ...base, payload: null })).toBe('empty')
  })
  it('hint без кандидатов: не найдено / ошибка с повтором / пусто с текстом', () => {
    const empty = (key: string) => sheetKind({ ...base, decision: { kind: 'empty', hint: { key, params: {} } } })
    for (const k of ['ticker_not_found', 'not_found', 'truncated_none']) expect(empty(`resolve.${k}`)).toBe('notfound')
    for (const k of ['failed', 'index_unavailable', 'market_data_unavailable', 'rpc_unavailable']) expect(empty(`resolve.${k}`)).toBe('error')
    for (const k of ['limit_reached', 'unsupported_link', 'unknown_account']) expect(empty(`resolve.${k}`)).toBe('empty')
  })
  it('сеть и сервер — разные ошибки', () => {
    expect(sheetKind({ ...base, error: new TypeError('Network request failed') })).toBe('offline')
    expect(sheetKind({ ...base, error: new Error('500') })).toBe('error')
    expect(sheetKind({ ...base, error: new TypeError('x is not a function') })).toBe('error')
  })
  it('кадр в стеке важнее остального', () => {
    expect(sheetKind({ ...base, hasFrame: true, error: new Error('x') })).toBe('result')
  })
})

describe('revealOpacity', () => {
  it('пороги макета', () => {
    expect(revealOpacity.scanning(0)).toBe(1)
    expect(revealOpacity.scanning(0.975)).toBe(1)
    expect(revealOpacity.scanning(1)).toBe(0)
  })
})

describe('pendingLabel / sourceHeader', () => {
  it('чип ассистента важнее текста', () => {
    expect(pendingLabel({ entity: { kind: 'ticker', symbol: 'WIF' }, text: '$BONK' })).toBe('$WIF')
  })
  it('первая сущность из текста; без сущностей null', () => {
    expect(pendingLabel({ text: `buy $QUILL ${USDC}` })).toBe('$QUILL')
    expect(pendingLabel({ text: 'hello' })).toBeNull()
    expect(pendingLabel(undefined)).toBeNull()
  })
  it('заголовок по источнику', () => {
    expect(sourceHeader({ imageUri: 'f' }).titleKey).toBe('overlay.src.screenshot')
    expect(sourceHeader({ text: 'abc' })).toMatchObject({ titleKey: 'overlay.src.selection', chars: 3 })
    expect(sourceHeader({ source: 'tile', text: 'abcd' })).toMatchObject({ titleKey: 'overlay.src.clipboard', chars: 4 })
    expect(sourceHeader({ source: 'clipboard' }).titleKey).toBe('overlay.src.clipboard')
    expect(sourceHeader(null).titleKey).toBe('overlay.src.screen')
  })
})
