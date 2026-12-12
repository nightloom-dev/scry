import { DiscoverResponse } from '@scry/shared'
import { describe, expect, it } from 'vitest'
import { pickFixture } from '../../../lib/api/fixtures'
import { FILTERS, toRows, xrayHref } from './discover'

const item = (mint: string, over = {}) => ({ mint, symbol: 'AAA', name: 'Aaa', logoUrl: null, priceUsd: 1, change24hPct: 2, level: 'CLEAN', note: null, ...over })
const res = (items: unknown[]) => ({ filter: 'fresh', items, updatedAt: '2026-12-11T19:30:00.000Z' }) as DiscoverResponse

describe('FILTERS', () => {
  it('ровно 5 фильтров §5.10', () => {
    expect(FILTERS).toEqual(['fresh', 'lp_dumps', 'clean_gainers', 'stocks', 'radar'])
  })
})

describe('toRows', () => {
  it('нет ответа и пустой список -> пусто', () => {
    expect(toRows(undefined)).toEqual([])
    expect(toRows(res([]))).toEqual([])
  })
  it('symbol пуст -> имя, затем начало mint; дубли mint схлопываются; level null сохраняется', () => {
    const rows = toRows(res([item('M1', { symbol: '' }), item('M1'), item('M2', { symbol: '', name: '', level: null })]))
    expect(rows.map((r) => [r.mint, r.title, r.level])).toEqual([['M1', 'Aaa', 'CLEAN'], ['M2', 'M2', null]])
  })
  it('мок по каждому фильтру проходит схему и ложится в список', () => {
    for (const f of FILTERS) {
      const r = DiscoverResponse.parse(pickFixture('discover', { filter: f }))
      expect(r.filter).toBe(f)
      expect(toRows(r).length).toBe(f === 'stocks' ? 0 : r.items.length)
    }
  })
})

describe('xrayHref', () => {
  it('ведёт на xray/token/[mint]', () => {
    expect(xrayHref('M1')).toEqual({ pathname: '/xray/token/[mint]', params: { mint: 'M1' } })
  })
})
