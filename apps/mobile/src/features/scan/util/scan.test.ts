import { describe, expect, it } from 'vitest'

import { scanOf, targetOfScan } from '../../overlay/util/overlay-flow'
import { normalizeEntityText } from '../../onboarding/util/onboarding'
import { targetRoute } from './scan'

describe('scan', () => {
  it('маршруты по виду цели', () => {
    expect(targetRoute({ kind: 'token', mint: 'M', symbol: null, name: null })).toEqual({ pathname: '/xray/token/[mint]', params: { mint: 'M' } })
    expect(targetRoute({ kind: 'ticker', symbol: 'QUILL' })).toEqual({ pathname: '/xray/ticker/[symbol]', params: { symbol: 'QUILL' } })
    expect(targetRoute({ kind: 'rwa', query: 'TSLA' })).toEqual({ pathname: '/xray/rwa/[id]', params: { id: 'TSLA' } })
    expect(targetRoute({ kind: 'wallet', address: 'W', token: 'M', postTimes: ['2026-01-01T00:00:00Z'] }).params).toEqual({ address: 'W', token: 'M', postTs: '2026-01-01T00:00:00Z' })
  })
  it('цель <-> запись скана без потерь', () => {
    for (const x of [
      { kind: 'token', mint: 'M', symbol: 'Q', name: 'Quill' },
      { kind: 'wallet', address: 'W' },
      { kind: 'ticker', symbol: 'Q' },
      { kind: 'rwa', query: 'TSLA' },
    ] as const) expect(targetOfScan({ ...scanOf(x), at: 1 })).toEqual(x)
  })
  it('голое слово — тикер, адрес и $тикер — как есть', () => {
    expect(normalizeEntityText('quill')).toBe('$quill')
    expect(normalizeEntityText('$QUILL')).toBe('$QUILL')
    expect(normalizeEntityText('7xKpAbCdEfGhIjKlMnOpQrStUvWxYz9fQa')).toBe('7xKpAbCdEfGhIjKlMnOpQrStUvWxYz9fQa')
  })
})
