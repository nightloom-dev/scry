import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { liveMockMessages } from '../../../lib/api/fixtures'
import { LIVE_IDLE_MS, LIVE_MAX_TRADES, LIVE_EMPTY, buyerShare, isInsiderSelling, openLive, parseLive, reduceLive, type LiveTrade } from './live-stream'

const W = '11111111111111111111111111111111'
const trade = (o: Partial<LiveTrade> = {}): LiveTrade => ({ type: 'trade', at: '2026-12-12T00:00:00Z', side: 'buy', usd: 10, wallet: W, insider: false, tx: 'sig', ...o })
const stats = (b: number, s: number) => ({ type: 'stats' as const, buyers5m: b, sellers5m: s, buyUsd5m: 1, sellUsd5m: 1 })

describe('агрегирование', () => {
  it('stats заменяет полосу, доля покупателей m5', () => {
    let st = reduceLive(LIVE_EMPTY, stats(3, 1))
    expect(buyerShare(st.stats)).toBe(0.75)
    st = reduceLive(st, stats(1, 3))
    expect(buyerShare(st.stats)).toBe(0.25)
    expect(buyerShare(null)).toBe(0.5)
    expect(buyerShare(stats(0, 0))).toBe(0.5)
  })
  it('лента: новые сверху, не длиннее N, price игнорируется', () => {
    let st = LIVE_EMPTY
    for (let i = 0; i < LIVE_MAX_TRADES + 5; i++) st = reduceLive(st, trade({ tx: `t${i}` }))
    expect(st.trades).toHaveLength(LIVE_MAX_TRADES)
    expect(st.trades[0]?.tx).toBe(`t${LIVE_MAX_TRADES + 4}`)
    expect(reduceLive(st, { type: 'price', at: '2026-12-12T00:00:00Z', usd: 1 })).toBe(st)
  })
  it('Insider selling now только для sell && insider', () => {
    expect(isInsiderSelling(trade({ side: 'sell', insider: true }))).toBe(true)
    expect(isInsiderSelling(trade({ side: 'buy', insider: true }))).toBe(false)
    expect(isInsiderSelling(trade({ side: 'sell', insider: false }))).toBe(false)
  })
})

describe('parseLive', () => {
  it('валидное принимает, мусор игнорирует', () => {
    expect(parseLive(JSON.stringify(stats(1, 2)))?.type).toBe('stats')
    for (const bad of ['not json', '{"type":"nope"}', '{"type":"trade"}', '42', 'null', undefined]) expect(parseLive(bad)).toBeNull()
  })
})

describe('reduce reset/closed', () => {
  it('closed замораживает, reset (смена пула) чистит', () => {
    const st = reduceLive(reduceLive(LIVE_EMPTY, trade()), { type: 'closed' })
    expect(st.closed).toBe(true)
    expect(st.trades).toHaveLength(1)
    expect(reduceLive(st, { type: 'reset' })).toBe(LIVE_EMPTY)
  })
  it('мок-фикстура валидна по LiveMessage', () => {
    for (const m of liveMockMessages) expect(parseLive(m)).not.toBeNull()
  })
})

describe('openLive', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  it('close() при размонтировании отписывается один раз', () => {
    const disconnect = vi.fn()
    const live = openLive(() => disconnect)
    live.close(); live.close()
    expect(disconnect).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(LIVE_IDLE_MS * 2)
    expect(disconnect).toHaveBeenCalledTimes(1)
  })
  it('через 10 мин без касаний отписывается; касание сдвигает срок', () => {
    const disconnect = vi.fn()
    const live = openLive(() => disconnect)
    vi.advanceTimersByTime(LIVE_IDLE_MS - 1000)
    live.touch()
    vi.advanceTimersByTime(LIVE_IDLE_MS - 1000)
    expect(disconnect).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(disconnect).toHaveBeenCalledTimes(1)
    live.touch() // после закрытия не оживает
    vi.advanceTimersByTime(LIVE_IDLE_MS)
    expect(disconnect).toHaveBeenCalledTimes(1)
  })
})
