import { INSTALL_HEADER, wsRoutes } from '@scry/shared'
import { useEffect, useReducer, useRef } from 'react'

import { apiBase, apiEnv, INSTALL_TOKEN_KEY } from '@/lib/api/client'
import { liveMockMessages } from '@/lib/api/fixtures'
import { secureTokenStore } from '@/lib/api/secure-store'
import { LIVE_EMPTY, openLive, parseLive, reduceLive } from '../util/live-stream'

// The RN constructor takes headers as a third argument; the DOM types in tsconfig do not know that.
const RnWebSocket = WebSocket as unknown as new (url: string, protocols?: undefined, o?: { headers: Record<string, string> }) => WebSocket

const MOCK_TICK_MS = 1500

/** Connect: in mock mode a timer over the fixture, otherwise WS `/v1/live?pool=&token=`. Returns an unsubscribe function. */
function connect(pool: string, mint: string, onMessage: (raw: unknown) => void, onClosed: () => void, sock: { send?: () => void }): () => void {
  if (apiEnv.mock) {
    let i = 0
    // tx is unique on every loop: it is the feed row key.
    const id = setInterval(() => {
      const m = liveMockMessages[i % liveMockMessages.length]!
      onMessage(m.type === 'trade' ? { ...m, tx: `${m.tx}-${i}` } : m)
      i++
    }, MOCK_TICK_MS)
    return () => { clearInterval(id); onClosed() }
  }
  let ws: WebSocket | undefined
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    ws?.close()
    onClosed()
  }
  secureTokenStore
    .get(INSTALL_TOKEN_KEY)
    .then((install) => {
      if (closed) return
      // token is the mint for the insider set; install auth goes in a header.
      const url = `${apiBase().replace(/^http/, 'ws')}${wsRoutes.live.path}?${new URLSearchParams({ pool, token: mint })}`
      ws = new RnWebSocket(url, undefined, install ? { headers: { [INSTALL_HEADER]: install } } : undefined)
      const s = ws
      sock.send = () => { if (s.readyState === WebSocket.OPEN) s.send('ping') } // any text frame keeps the stream alive
      ws.onmessage = (e) => { if (!closed) onMessage(e.data) }
      ws.onclose = close
      ws.onerror = close
    })
    .catch(close)
  return close
}

/**
 * Live stream of an X-Ray pool: opens once the pool is known (after the header renders),
 * closes on unmount and after 10 min without touches on the card.
 */
export function useLiveStream(pool: string | undefined, mint: string) {
  const [state, dispatch] = useReducer(reduceLive, LIVE_EMPTY)
  const touch = useRef<() => void>(() => {})
  useEffect(() => {
    dispatch({ type: 'reset' }) // another pool (the sheet reuses the card): do not show the old data
    if (!pool) return
    const sock: { send?: () => void } = {}
    const live = openLive(
      () => connect(pool, mint, (raw) => { const m = parseLive(raw); if (m) dispatch(m) }, () => dispatch({ type: 'closed' }), sock),
      undefined,
      () => sock.send?.(),
    )
    touch.current = live.touch
    return live.close
  }, [pool, mint])
  return { state, touch: () => touch.current() }
}
