import { describe, expect, it } from 'vitest'
import { walletView } from './wallet-view'

const none = { verdict: undefined, pnl30d: undefined, fundedBy: undefined, rugDeployerTransfers: undefined, pastCalls: undefined, viewer: undefined }
const head = { key: 'h', params: {} }

describe('walletView', () => {
  it('no fields, no blocks', () => {
    expect(walletView(none)).toEqual({ kind: null, verdict: null, pnl: null, lines: [] })
    expect(walletView({ ...none, verdict: null, pnl30d: null, fundedBy: null, rugDeployerTransfers: null, pastCalls: null, viewer: null }).lines).toEqual([])
  })
  it('no past calls: no "0 of 0 still held" line', () => {
    expect(walletView({ ...none, pastCalls: { total: 0, stillHeld: 0 } }).lines).toEqual([])
  })

  it('builds the blocks of a trader wallet', () => {
    const w = walletView({
      verdict: { kind: 'TRADER', level: 'CLEAN', score: 81, headline: head, computedBy: 'SCRY' },
      pnl30d: { realizedUsd: 6000, series: [[1, 0], [2, 6000]], trades: 213, winRate: 0.61 },
      fundedBy: { address: 'A'.repeat(32), kind: 'exchange', label: null, at: null },
      rugDeployerTransfers: 0,
      pastCalls: { total: 9, stillHeld: 2 },
      viewer: { sharedTokens: [{ mint: 'M'.repeat(32), symbol: 'QUILL' }, { mint: 'N'.repeat(32), symbol: null }], heldCalls: 0 },
    })
    expect(w.kind).toBe('TRADER')
    expect(w.verdict).toMatchObject({ level: 'CLEAN', score: 81 })
    expect(w.pnl?.usd).toBe(6000)
    expect(w.lines.map((l) => [l.key, l.value])).toEqual([
      ['win', { key: 'wallet_xray.extra.win_value', params: { pct: 61, trades: 213 } }],
      ['funded', { key: 'wallet_xray.extra.funded.exchange', params: {} }],
      ['rug', { key: 'wallet_xray.extra.rug_none', params: {} }],
      ['past', { key: 'wallet_xray.extra.past_value', params: { held: 2, total: 9 } }],
      ['you', { key: 'wallet_xray.extra.you_shared.two', params: { a: '$QUILL', b: 'NNNN\u2026NNNN', n: 0 } }],
    ])
  })

  it('shiller, UNKNOWN without a label, rug, and "none of his calls"', () => {
    expect(walletView({ ...none, verdict: { kind: 'SHILLER', level: 'DANGER', score: 12, headline: head, computedBy: 'SCRY' } }).kind).toBe('SHILLER')
    expect(walletView({ ...none, verdict: { kind: 'UNKNOWN', level: 'CAUTION', score: 50, headline: head, computedBy: 'SCRY' } }).kind).toBeNull()
    const w = walletView({ ...none, rugDeployerTransfers: 3, fundedBy: { address: 'A'.repeat(32), kind: 'deployer', label: 'Dev X', at: null }, viewer: { sharedTokens: [], heldCalls: 0 }, pnl30d: { realizedUsd: -5, series: [], trades: 0, winRate: null } })
    expect(w.lines.map((l) => [l.key, typeof l.value === 'string' ? l.value : l.value.key, l.tone])).toEqual([
      ['funded', 'Dev X', 'danger'],
      ['rug', 'wallet_xray.extra.rug_n', 'danger'],
      ['you', 'wallet_xray.extra.you_none', 'ink'],
    ])
  })

  it('You: holds calls, and heldCalls null with no shared tokens', () => {
    const y = (heldCalls: number | null) => walletView({ ...none, viewer: { sharedTokens: [], heldCalls } }).lines
    expect(y(2)).toMatchObject([{ label: 'wallet_xray.extra.you_hold', value: { key: 'wallet_xray.extra.you_held', params: { n: 2 } } }])
    expect(y(null)).toEqual([])
  })
})
