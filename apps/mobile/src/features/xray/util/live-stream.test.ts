import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { liveMockMessages } from '../../../lib/api/fixtures'
import { LIVE_IDLE_MS, LIVE_KEEPALIVE_MS, LIVE_MAX_TRADES, LIVE_EMPTY, buyerShare, isInsiderSelling, openLive, parseLive, sharePct, pctOf, flowView, flowTradeOf, walletTradeOf, tradeAgeSec, reduceLive, type LiveTrade } from './live-stream'

const W = '11111111111111111111111111111111'
const trade = (o: Partial<LiveTrade> = {}): LiveTrade => ({ type: 'trade', at: '2026-12-12T00:00:00Z', side: 'buy', usd: 10, wallet: W, insider: false, tx: 'sig', ...o })
const stats = (b: number, s: number) => ({ type: 'stats' as const, buyers5m: b, sellers5m: s, buyUsd5m: 1, sellUsd5m: 1 })

describe('aggregation', () => {
  it('stats replaces the strip and sets the 5-minute buyer share', () => {
    let st = reduceLive(LIVE_EMPTY, stats(3, 1))
    expect(buyerShare(st.stats)).toBe(0.75)
    st = reduceLive(st, stats(1, 3))
    expect(buyerShare(st.stats)).toBe(0.25)
    expect(buyerShare(null)).toBe(0.5)
    expect(buyerShare(stats(0, 0))).toBe(0.5)
  })
  it('feed: newest first, capped at N, price is ignored', () => {
    let st = LIVE_EMPTY
    for (let i = 0; i < LIVE_MAX_TRADES + 5; i++) st = reduceLive(st, trade({ tx: `t${i}` }))
    expect(st.trades).toHaveLength(LIVE_MAX_TRADES)
    expect(st.trades[0]?.tx).toBe(`t${LIVE_MAX_TRADES + 4}`)
    expect(reduceLive(st, { type: 'price', at: '2026-12-12T00:00:00Z', usd: 1 })).toBe(st)
  })
  it('Insider selling now only for sell && insider', () => {
    expect(isInsiderSelling(trade({ side: 'sell', insider: true }))).toBe(true)
    expect(isInsiderSelling(trade({ side: 'buy', insider: true }))).toBe(false)
    expect(isInsiderSelling(trade({ side: 'sell', insider: false }))).toBe(false)
  })
})

describe('parseLive', () => {
  it('accepts valid messages and ignores garbage', () => {
    expect(parseLive(JSON.stringify(stats(1, 2)))?.type).toBe('stats')
    for (const bad of ['not json', '{"type":"nope"}', '{"type":"trade"}', '42', 'null', undefined]) expect(parseLive(bad)).toBeNull()
  })
})

describe('reduce reset/closed', () => {
  it('closed freezes the state, reset (pool change) clears it', () => {
    const st = reduceLive(reduceLive(LIVE_EMPTY, trade()), { type: 'closed' })
    expect(st.closed).toBe(true)
    expect(st.trades).toHaveLength(1)
    expect(reduceLive(st, { type: 'reset' })).toBe(LIVE_EMPTY)
  })
  it('the mock fixture is a valid LiveMessage', () => {
    for (const m of liveMockMessages) expect(parseLive(m)).not.toBeNull()
  })
})

describe('openLive', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  it('close() on unmount unsubscribes once', () => {
    const disconnect = vi.fn()
    const live = openLive(() => disconnect)
    live.close(); live.close()
    expect(disconnect).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(LIVE_IDLE_MS * 2)
    expect(disconnect).toHaveBeenCalledTimes(1)
  })
  it('a touch sends a frame at most once a minute', () => {
    const send = vi.fn()
    const live = openLive(() => () => {}, LIVE_IDLE_MS, send)
    live.touch()
    expect(send).not.toHaveBeenCalled() // the connection has just opened
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS)
    live.touch(); live.touch()
    expect(send).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS - 1)
    live.touch()
    expect(send).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    live.touch()
    expect(send).toHaveBeenCalledTimes(2)
    live.close(); vi.advanceTimersByTime(LIVE_KEEPALIVE_MS); live.touch()
    expect(send).toHaveBeenCalledTimes(2)
  })
  it('a touch within a minute of opening or of the last frame sends the frame exactly a minute after it', () => {
    const send = vi.fn()
    const live = openLive(() => () => {}, LIVE_IDLE_MS, send)
    vi.advanceTimersByTime(20_000)
    live.touch(); live.touch()
    expect(send).not.toHaveBeenCalled()
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS - 20_000 - 1)
    expect(send).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(send).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS)
    expect(send).toHaveBeenCalledTimes(1) // no new touches, so nothing more is sent
  })
  it('no touches, no frames', () => {
    const send = vi.fn()
    openLive(() => () => {}, LIVE_IDLE_MS, send)
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS * 3)
    expect(send).not.toHaveBeenCalled()
  })
  it('close() cancels the deferred frame', () => {
    const send = vi.fn()
    const live = openLive(() => () => {}, LIVE_IDLE_MS, send)
    live.touch(); live.close()
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS * 2)
    expect(send).not.toHaveBeenCalled()
  })
  it('unsubscribes after 10 minutes without touches; a touch moves the deadline', () => {
    const disconnect = vi.fn()
    const live = openLive(() => disconnect)
    vi.advanceTimersByTime(LIVE_IDLE_MS - 1000)
    live.touch()
    vi.advanceTimersByTime(LIVE_IDLE_MS - 1000)
    expect(disconnect).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(disconnect).toHaveBeenCalledTimes(1)
    live.touch() // does not revive after close
    vi.advanceTimersByTime(LIVE_IDLE_MS)
    expect(disconnect).toHaveBeenCalledTimes(1)
  })
})

describe('feed view', () => {
  it('sharePct: sums to 100, 50/50 without data', () => {
    expect(sharePct(null)).toEqual({ buy: 50, sell: 50 })
    expect(sharePct({ type: 'stats', buyers5m: 41, sellers5m: 59, buyUsd5m: 0, sellUsd5m: 0 })).toEqual({ buy: 41, sell: 59 })
    expect(sharePct({ type: 'stats', buyers5m: 1, sellers5m: 2, buyUsd5m: 0, sellUsd5m: 0 })).toEqual({ buy: 33, sell: 67 })
  })
  it('tradeAgeSec: seconds, never negative, garbage gives 0', () => {
    const now = Date.parse('2026-12-12T10:00:10Z')
    expect(tradeAgeSec('2026-12-12T10:00:05Z', now)).toBe(5)
    expect(tradeAgeSec('2026-12-12T10:00:20Z', now)).toBe(0)
    expect(tradeAgeSec('n/a', now)).toBe(0)
  })
})

describe('Live flow from the contract', () => {
  const row = { side: 'sell' as const, mint: W, symbol: 'X', amountSol: 1, valueUsd: null, trader: W, txHash: 'h1', at: '2026-12-12T00:00:00Z' }
  const flow = { buyShare: 0.41, trades: [row] }
  it('pctOf: share 0..1 to whole percents summing to 100, out-of-range values are clamped', () => {
    expect(pctOf(0.41)).toEqual({ buy: 41, sell: 59 })
    expect(pctOf(2)).toEqual({ buy: 100, sell: 0 })
    expect(pctOf(-1)).toEqual({ buy: 0, sell: 100 })
  })
  it('flowTradeOf: maps the fields of the contract TradeRow', () => {
    expect(flowTradeOf(row)).toEqual({ key: 'h1', side: 'sell', usd: null, sol: 1, wallet: W, at: row.at })
  })
  it('walletTradeOf: the label is the trade token ($symbol or a shortened mint)', () => {
    expect(walletTradeOf(row).label).toBe('$X')
    expect(walletTradeOf({ ...row, symbol: null }).label).toBe('1111\u20261111')
  })
  it('flowView: null without a stream and liveFlow; a static block with liveFlow only', () => {
    expect(flowView(LIVE_EMPTY, null)).toBeNull()
    expect(flowView(null, undefined)).toBeNull()
    expect(flowView(LIVE_EMPTY, flow)).toMatchObject({ pct: { buy: 41, sell: 59 }, live: false, trades: [{ key: 'h1' }] })
  })
  it('flowView: a live stream with data wins over liveFlow, a closed one without data yields to it', () => {
    const live = reduceLive(LIVE_EMPTY, stats(3, 1))
    expect(flowView(live, flow)).toMatchObject({ pct: { buy: 75, sell: 25 }, live: true })
    expect(flowView(reduceLive(LIVE_EMPTY, trade()), null)).toMatchObject({ live: true, pct: null })
    expect(flowView({ ...LIVE_EMPTY, closed: true }, flow)).toMatchObject({ live: false, pct: { buy: 41, sell: 59 } })
  })
})
