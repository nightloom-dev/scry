import { LiveMessage, type TradeRow, type XrayRwaResponse } from '@scry/shared'

import { ellipsify } from '../../../lib/format'

/** Idle means no touches on the card for 10 minutes. */
export const LIVE_IDLE_MS = 10 * 60 * 1000
/** The server closes the stream after 10 minutes without a text frame from the client, so we send at most one per minute. */
export const LIVE_KEEPALIVE_MS = 60 * 1000
export const LIVE_MAX_TRADES = 20

type Stats = Extract<LiveMessage, { type: 'stats' }>
export type LiveTrade = Extract<LiveMessage, { type: 'trade' }>
/** closed: the stream is closed (dropped or idle). The data is frozen and "Live" is not shown. */
export type LiveState = { stats: Stats | null; trades: LiveTrade[]; closed: boolean }
export const LIVE_EMPTY: LiveState = { stats: null, trades: [], closed: false }
export type LiveAction = LiveMessage | { type: 'reset' } | { type: 'closed' }

/** Server message to LiveMessage; garbage (not JSON, or not matching the schema) gives null. */
export function parseLive(raw: unknown): LiveMessage | null {
  try {
    const r = LiveMessage.safeParse(typeof raw === 'string' ? JSON.parse(raw) : raw)
    return r.success ? r.data : null
  } catch {
    return null
  }
}

/** stats replaces the strip, trade goes to the front of the feed (at most N), price is not needed by the block. */
export function reduceLive(s: LiveState, m: LiveAction): LiveState {
  if (m.type === 'reset') return LIVE_EMPTY
  if (m.type === 'closed') return s.closed ? s : { ...s, closed: true }
  if (m.type === 'stats') return { ...s, stats: m }
  if (m.type === 'trade') return { ...s, trades: [m, ...s.trades].slice(0, LIVE_MAX_TRADES) }
  return s
}

export const isInsiderSelling = (t: Pick<FlowTrade, 'side' | 'insider'>) => t.side === 'sell' && !!t.insider

/** Share of buyers over 5 minutes, 0..1; 0.5 when there is no data. */
export const buyerShare = (s: Stats | null) => {
  const n = s ? s.buyers5m + s.sellers5m : 0
  return n > 0 && s ? s.buyers5m / n : 0.5
}

/**
 * Stream lifecycle: `connect` opens the source and returns how to close it.
 * close() unsubscribes (on unmount); the stream also closes itself idleMs after the last touch().
 */
export function openLive(connect: () => () => void, idleMs = LIVE_IDLE_MS, send?: () => void) {
  const disconnect = connect()
  let sentAt = Date.now() // the connection has just opened: the server timer starts from this moment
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
    // a touch within a minute of the last frame: the frame goes out at sentAt + 1 minute instead of being lost
    if (wait <= 0) fire()
    else pending = setTimeout(fire, wait)
  }
  arm() // opening is not a touch: no touches, no frames
  return { touch, close }
}

/** Buy share 0..1 to whole buy/sell percentages (summing to 100). */
export const pctOf = (share: number) => {
  const buy = Math.round(Math.min(1, Math.max(0, share)) * 100)
  return { buy, sell: 100 - buy }
}
/** Buyer/seller shares over 5 minutes in percent; 50/50 when there is no data. */
export const sharePct = (s: Stats | null) => pctOf(buyerShare(s))

/** A trade feed row shared by the live stream and the contract `TradeRow` (Live flow, the wallet's Recent trades). */
export type FlowTrade = { key: string; side: 'buy' | 'sell'; usd: number | null; sol?: number | null; wallet: string; at: string; insider?: boolean; label?: string }
export const flowTradeOfLive = (t: LiveTrade): FlowTrade => ({ key: t.tx, side: t.side, usd: t.usd, wallet: t.wallet, at: t.at, insider: t.insider })
export const flowTradeOf = (t: TradeRow): FlowTrade => ({ key: t.txHash, side: t.side, usd: t.valueUsd, sol: t.amountSol, wallet: t.trader, at: t.at })

/** The wallet's "Recent trades": the row label is the trade's token (the trader is always this wallet). */
export const walletTradeOf = (r: TradeRow): FlowTrade => ({ ...flowTradeOf(r), label: r.symbol ? `$${r.symbol}` : ellipsify(r.mint) })

type LiveFlow = NonNullable<XrayRwaResponse['liveFlow']>
export type FlowView = { pct: { buy: number; sell: number } | null; trades: FlowTrade[]; live: boolean }

/**
 * What the Live flow block draws: the live stream if it has produced anything (strip or trades); otherwise the X-Ray
 * response's `liveFlow` (buy share, pool trades); otherwise nothing. A closed stream with no data also yields to `liveFlow`.
 */
export function flowView(state: LiveState | null, flow: LiveFlow | null | undefined): FlowView | null {
  if (state && !state.closed && (state.stats || state.trades.length)) {
    return { pct: state.stats ? sharePct(state.stats) : null, trades: state.trades.map(flowTradeOfLive), live: true }
  }
  if (flow) return { pct: pctOf(flow.buyShare), trades: flow.trades.map(flowTradeOf), live: false }
  return null
}

/** Trade age in seconds (never below 0); an unparseable time gives 0. */
export const tradeAgeSec = (at: string, nowMs: number) => {
  const ms = Date.parse(at)
  return Number.isFinite(ms) ? Math.max(0, Math.floor((nowMs - ms) / 1000)) : 0
}
