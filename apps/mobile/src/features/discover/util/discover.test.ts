import type { DiscoverResponse } from '@scry/shared'
import { describe, expect, it } from 'vitest'
import { createApi } from '../../../lib/api/client'
import { memoryStore } from '../../../lib/api/storage'
import { FILTERS, toRows } from './discover'

const item = (mint: string, over = {}) => ({ mint, symbol: 'AAA', name: 'Aaa', logoUrl: null, priceUsd: 1, change24hPct: 2, level: 'CLEAN', note: null, ...over })
const res = (items: unknown[]) => ({ filter: 'fresh', items, updatedAt: '2026-12-11T19:30:00.000Z' }) as DiscoverResponse

describe('FILTERS', () => {
  it('exactly 5 filters', () => {
    expect(FILTERS).toEqual(['fresh', 'lp_dumps', 'clean_gainers', 'stocks', 'radar'])
  })
})

describe('toRows', () => {
  it('no response and an empty list -> empty', () => {
    expect(toRows(undefined)).toEqual([])
    expect(toRows(res([]))).toEqual([])
  })
  it('empty symbol -> name, then mint prefix; duplicate mints collapse; null level is kept', () => {
    const rows = toRows(res([item('M1', { symbol: '' }), item('M1'), item('M2', { symbol: '', name: '', level: null })]))
    expect(rows.map((r) => [r.mint, r.title, r.level])).toEqual([['M1', 'Aaa', 'CLEAN'], ['M2', 'M2', null]])
  })
  it('mock client answers by the filter from the query', async () => {
    const api = createApi({ baseUrl: 'http://x', store: memoryStore(), mock: true })
    for (const f of FILTERS) {
      const r = await api('discover', { query: { filter: f } })
      expect(r.filter).toBe(f)
      expect(toRows(r).length > 0).toBe(f !== 'stocks')
    }
  })
})
