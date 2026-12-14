import { LiveMessage, type TradeRow, type XrayRwaResponse } from '@scry/shared'

import { ellipsify } from '../../../lib/format'

/** Бездействие = нет касаний карточки 10 мин (§4.6). */
export const LIVE_IDLE_MS = 10 * 60 * 1000
/** Сервер закрывает поток через 10 мин без текстового кадра клиента: шлём не чаще раза в минуту. */
export const LIVE_KEEPALIVE_MS = 60 * 1000
export const LIVE_MAX_TRADES = 20

type Stats = Extract<LiveMessage, { type: 'stats' }>
export type LiveTrade = Extract<LiveMessage, { type: 'trade' }>
/** closed: поток закрыт (обрыв, бездействие) — данные заморожены, «Live» не показываем. */
export type LiveState = { stats: Stats | null; trades: LiveTrade[]; closed: boolean }
export const LIVE_EMPTY: LiveState = { stats: null, trades: [], closed: false }
export type LiveAction = LiveMessage | { type: 'reset' } | { type: 'closed' }

/** Сообщение сервера → LiveMessage; мусор (не JSON, не по схеме) → null. */
export function parseLive(raw: unknown): LiveMessage | null {
  try {
    const r = LiveMessage.safeParse(typeof raw === 'string' ? JSON.parse(raw) : raw)
    return r.success ? r.data : null
  } catch {
    return null
  }
}

/** stats заменяет полосу, trade идёт в начало ленты (≤ N), price блоку не нужен. */
export function reduceLive(s: LiveState, m: LiveAction): LiveState {
  if (m.type === 'reset') return LIVE_EMPTY
  if (m.type === 'closed') return s.closed ? s : { ...s, closed: true }
  if (m.type === 'stats') return { ...s, stats: m }
  if (m.type === 'trade') return { ...s, trades: [m, ...s.trades].slice(0, LIVE_MAX_TRADES) }
  return s
}

export const isInsiderSelling = (t: Pick<FlowTrade, 'side' | 'insider'>) => t.side === 'sell' && !!t.insider

/** Доля покупателей m5, 0..1; нет данных → 0.5. */
export const buyerShare = (s: Stats | null) => {
  const n = s ? s.buyers5m + s.sellers5m : 0
  return n > 0 && s ? s.buyers5m / n : 0.5
}

/**
 * Жизненный цикл потока: `connect` открывает источник и возвращает его закрытие.
 * close() — отписка (размонтирование); само закрывается через idleMs после последнего touch().
 */
export function openLive(connect: () => () => void, idleMs = LIVE_IDLE_MS, send?: () => void) {
  const disconnect = connect()
  let sentAt = Date.now() // соединение только открыто: серверный таймер идёт с этого момента
  let timer: ReturnType<typeof setTimeout>
  let pending: ReturnType<typeof setTimeout> | undefined
  let done = false
  const close = () => {
    if (done) return
    done = true
    clearTimeout(timer)
    clearTimeout(pending)
    disconnect()
  }
  const arm = () => {
    clearTimeout(timer)
    timer = setTimeout(close, idleMs)
  }
  const touch = () => {
    if (done) return
    arm()
    if (!send || pending) return
    const wait = sentAt + LIVE_KEEPALIVE_MS - Date.now()
    const fire = () => {
      pending = undefined
      sentAt = Date.now()
      send()
    }
    // последнее касание внутри минуты после кадра: кадр уходит в sentAt+минуту, а не теряется
    if (wait <= 0) fire()
    else pending = setTimeout(fire, wait)
  }
  arm() // открытие — не касание: кадров без касаний нет
  return { touch, close }
}

/** Доля покупок 0..1 -> целые проценты покупки/продажи (в сумме 100). */
export const pctOf = (share: number) => {
  const buy = Math.round(Math.min(1, Math.max(0, share)) * 100)
  return { buy, sell: 100 - buy }
}
/** Доли покупателей/продавцов m5 в процентах; нет данных -> 50/50. */
export const sharePct = (s: Stats | null) => pctOf(buyerShare(s))

/** Строка ленты сделок: общая для живого потока и контрактного `TradeRow` (Live flow, Recent trades кошелька). */
export type FlowTrade = { key: string; side: 'buy' | 'sell'; usd: number | null; sol?: number | null; wallet: string; at: string; insider?: boolean; label?: string }
export const flowTradeOfLive = (t: LiveTrade): FlowTrade => ({ key: t.tx, side: t.side, usd: t.usd, wallet: t.wallet, at: t.at, insider: t.insider })
export const flowTradeOf = (t: TradeRow): FlowTrade => ({ key: t.txHash, side: t.side, usd: t.valueUsd, sol: t.amountSol, wallet: t.trader, at: t.at })

/** «Recent trades» кошелька: подпись строки — токен сделки (трейдер везде один — этот кошелёк). */
export const walletTradeOf = (r: TradeRow): FlowTrade => ({ ...flowTradeOf(r), label: r.symbol ? `$${r.symbol}` : ellipsify(r.mint, 4) })

type LiveFlow = NonNullable<XrayRwaResponse['liveFlow']>
export type FlowView = { pct: { buy: number; sell: number } | null; trades: FlowTrade[]; live: boolean }

/**
 * Что рисует блок Live flow: живой поток, если он что-то дал (полоса или сделки); иначе `liveFlow` ответа X-Ray
 * (доля покупок, сделки пула); иначе ничего. Закрытый поток без данных тоже уступает `liveFlow`.
 */
export function flowView(state: LiveState | null, flow: LiveFlow | null | undefined): FlowView | null {
  if (state && !state.closed && (state.stats || state.trades.length)) {
    return { pct: state.stats ? sharePct(state.stats) : null, trades: state.trades.map(flowTradeOfLive), live: true }
  }
  if (flow) return { pct: pctOf(flow.buyShare), trades: flow.trades.map(flowTradeOf), live: false }
  return null
}

/** Возраст сделки в секундах (не меньше 0); битое время -> 0. */
export const tradeAgeSec = (at: string, nowMs: number) => {
  const ms = Date.parse(at)
  return Number.isFinite(ms) ? Math.max(0, Math.floor((nowMs - ms) / 1000)) : 0
}
