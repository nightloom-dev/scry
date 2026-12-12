import { LiveMessage } from '@scry/shared'

/** Бездействие = нет касаний карточки 10 мин (§4.6). */
export const LIVE_IDLE_MS = 10 * 60 * 1000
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

export const isInsiderSelling = (t: LiveTrade) => t.side === 'sell' && t.insider

/** Доля покупателей m5, 0..1; нет данных → 0.5. */
export const buyerShare = (s: Stats | null) => {
  const n = s ? s.buyers5m + s.sellers5m : 0
  return n > 0 && s ? s.buyers5m / n : 0.5
}

/**
 * Жизненный цикл потока: `connect` открывает источник и возвращает его закрытие.
 * close() — отписка (размонтирование); само закрывается через idleMs после последнего touch().
 */
export function openLive(connect: () => () => void, idleMs = LIVE_IDLE_MS) {
  const disconnect = connect()
  let timer: ReturnType<typeof setTimeout>
  let done = false
  const close = () => {
    if (done) return
    done = true
    clearTimeout(timer)
    disconnect()
  }
  const touch = () => {
    if (done) return
    clearTimeout(timer)
    timer = setTimeout(close, idleMs)
  }
  touch()
  return { touch, close }
}

/** Доли покупателей/продавцов в целых процентах (в сумме 100); нет данных -> 50/50. */
export const sharePct = (s: Stats | null) => {
  const buy = Math.round(buyerShare(s) * 100)
  return { buy, sell: 100 - buy }
}

/** Возраст сделки в секундах (не меньше 0); битое время -> 0. */
export const tradeAgeSec = (at: string, nowMs: number) => {
  const ms = Date.parse(at)
  return Number.isFinite(ms) ? Math.max(0, Math.floor((nowMs - ms) / 1000)) : 0
}
