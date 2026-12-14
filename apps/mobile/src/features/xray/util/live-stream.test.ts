import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { liveMockMessages } from '../../../lib/api/fixtures'
import { LIVE_IDLE_MS, LIVE_KEEPALIVE_MS, LIVE_MAX_TRADES, LIVE_EMPTY, buyerShare, isInsiderSelling, openLive, parseLive, sharePct, pctOf, flowView, flowTradeOf, walletTradeOf, tradeAgeSec, reduceLive, type LiveTrade } from './live-stream'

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
  it('касание шлёт кадр не чаще раза в минуту', () => {
    const send = vi.fn()
    const live = openLive(() => () => {}, LIVE_IDLE_MS, send)
    live.touch()
    expect(send).not.toHaveBeenCalled() // соединение только открыто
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
  it('касание внутри минуты от открытия или кадра: кадр уходит ровно через минуту от него', () => {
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
    expect(send).toHaveBeenCalledTimes(1) // без новых касаний больше не шлём
  })
  it('без касаний кадров нет', () => {
    const send = vi.fn()
    openLive(() => () => {}, LIVE_IDLE_MS, send)
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS * 3)
    expect(send).not.toHaveBeenCalled()
  })
  it('close() отменяет отложенный кадр', () => {
    const send = vi.fn()
    const live = openLive(() => () => {}, LIVE_IDLE_MS, send)
    live.touch(); live.close()
    vi.advanceTimersByTime(LIVE_KEEPALIVE_MS * 2)
    expect(send).not.toHaveBeenCalled()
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

describe('вид ленты', () => {
  it('sharePct: в сумме 100, без данных 50/50', () => {
    expect(sharePct(null)).toEqual({ buy: 50, sell: 50 })
    expect(sharePct({ type: 'stats', buyers5m: 41, sellers5m: 59, buyUsd5m: 0, sellUsd5m: 0 })).toEqual({ buy: 41, sell: 59 })
    expect(sharePct({ type: 'stats', buyers5m: 1, sellers5m: 2, buyUsd5m: 0, sellUsd5m: 0 })).toEqual({ buy: 33, sell: 67 })
  })
  it('tradeAgeSec: секунды, не отрицательные, мусор -> 0', () => {
    const now = Date.parse('2026-12-12T10:00:10Z')
    expect(tradeAgeSec('2026-12-12T10:00:05Z', now)).toBe(5)
    expect(tradeAgeSec('2026-12-12T10:00:20Z', now)).toBe(0)
    expect(tradeAgeSec('нет', now)).toBe(0)
  })
})

describe('Live flow из контракта', () => {
  const row = { side: 'sell' as const, mint: W, symbol: 'X', amountSol: 1, valueUsd: null, trader: W, txHash: 'h1', at: '2026-12-12T00:00:00Z' }
  const flow = { buyShare: 0.41, trades: [row] }
  it('pctOf: доля 0..1 -> целые проценты, в сумме 100, вне диапазона зажимается', () => {
    expect(pctOf(0.41)).toEqual({ buy: 41, sell: 59 })
    expect(pctOf(2)).toEqual({ buy: 100, sell: 0 })
    expect(pctOf(-1)).toEqual({ buy: 0, sell: 100 })
  })
  it('flowTradeOf: поля контрактного TradeRow', () => {
    expect(flowTradeOf(row)).toEqual({ key: 'h1', side: 'sell', usd: null, sol: 1, wallet: W, at: row.at })
  })
  it('walletTradeOf: подпись — токен сделки ($символ или сокращённый mint)', () => {
    expect(walletTradeOf(row).label).toBe('$X')
    expect(walletTradeOf({ ...row, symbol: null }).label).toBe('1111\u20261111')
  })
  it('flowView: нет ни потока, ни liveFlow -> null; только liveFlow -> статичный блок', () => {
    expect(flowView(LIVE_EMPTY, null)).toBeNull()
    expect(flowView(null, undefined)).toBeNull()
    expect(flowView(LIVE_EMPTY, flow)).toMatchObject({ pct: { buy: 41, sell: 59 }, live: false, trades: [{ key: 'h1' }] })
  })
  it('flowView: живой поток с данными важнее liveFlow, закрытый без данных уступает ему', () => {
    const live = reduceLive(LIVE_EMPTY, stats(3, 1))
    expect(flowView(live, flow)).toMatchObject({ pct: { buy: 75, sell: 25 }, live: true })
    expect(flowView(reduceLive(LIVE_EMPTY, trade()), null)).toMatchObject({ live: true, pct: null })
    expect(flowView({ ...LIVE_EMPTY, closed: true }, flow)).toMatchObject({ live: false, pct: { buy: 41, sell: 59 } })
  })
})
