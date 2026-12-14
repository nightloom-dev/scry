import { beforeEach, describe, expect, it, vi } from 'vitest'

const mem = new Map<string, string>()
vi.mock('./storage', () => ({ appStorage: { getString: (k: string) => mem.get(k), set: (k: string, v: string) => void mem.set(k, v) } }))

import { MAX_RECENT_SCANS, addScan, clearRecentScans, getRecentScans, parseRecentScans, recordScan } from './recent-scans'

describe('recent scans', () => {
  beforeEach(() => mem.clear())

  it('empty and garbage -> []', () => {
    expect(parseRecentScans(undefined)).toEqual([])
    expect(parseRecentScans('{oops')).toEqual([])
    expect(parseRecentScans('{"a":1}')).toEqual([])
    expect(parseRecentScans(JSON.stringify([{ kind: 'nft', id: 'x', at: 1 }, { kind: 'token', id: 'm', at: 2 }]))).toEqual([{ kind: 'token', id: 'm', at: 2 }])
  })

  it('newest first, a repeat raises the entry and does not duplicate it', () => {
    recordScan({ kind: 'token', id: 'A' }, 1)
    recordScan({ kind: 'wallet', id: 'B' }, 2)
    recordScan({ kind: 'token', id: 'A' }, 3)
    expect(getRecentScans().map((s) => [s.id, s.at])).toEqual([['A', 3], ['B', 2]])
  })

  it('the same id of different kinds gives different entries', () => {
    recordScan({ kind: 'token', id: 'SOL' }, 1)
    recordScan({ kind: 'ticker', id: 'SOL' }, 2)
    expect(getRecentScans()).toHaveLength(2)
  })

  it('the label is kept if the repeated open does not know it', () => {
    recordScan({ kind: 'token', id: 'A', symbol: 'QUILL', name: 'Quill' }, 1)
    recordScan({ kind: 'token', id: 'A' }, 2)
    expect(getRecentScans()[0]).toMatchObject({ symbol: 'QUILL', name: 'Quill', at: 2 })
  })

  it(`at most ${MAX_RECENT_SCANS}, old ones drop out`, () => {
    let list = parseRecentScans(undefined)
    for (let i = 0; i < 25; i++) list = addScan(list, { kind: 'ticker', id: `T${i}`, at: i })
    expect(list).toHaveLength(MAX_RECENT_SCANS)
    expect(list[0]!.id).toBe('T24')
    expect(list.at(-1)!.id).toBe('T5')
  })

  it('clear', () => {
    recordScan({ kind: 'token', id: 'A' }, 1)
    clearRecentScans()
    expect(getRecentScans()).toEqual([])
  })
})
