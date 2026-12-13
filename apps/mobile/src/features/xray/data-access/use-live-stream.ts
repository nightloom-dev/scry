import { INSTALL_HEADER, wsRoutes } from '@scry/shared'
import { useEffect, useReducer, useRef } from 'react'

import { apiBase, apiEnv, INSTALL_TOKEN_KEY } from '@/lib/api/client'
import { liveMockMessages } from '@/lib/api/fixtures'
import { secureTokenStore } from '@/lib/api/secure-store'
import { LIVE_EMPTY, openLive, parseLive, reduceLive } from '../util/live-stream'

// RN-конструктор принимает заголовки третьим аргументом; в tsconfig типы DOM-овские.
const RnWebSocket = WebSocket as unknown as new (url: string, protocols?: undefined, o?: { headers: Record<string, string> }) => WebSocket

const MOCK_TICK_MS = 1500

/** Подключение: мок — таймер по фикстуре, иначе WS `/v1/live?pool=&token=`. Возвращает отписку. */
function connect(pool: string, mint: string, onMessage: (raw: unknown) => void, onClosed: () => void, sock: { send?: () => void }): () => void {
  if (apiEnv.mock) {
    let i = 0
    // tx уникален на каждом круге: он ключ строки ленты.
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
      // token — mint для insider set (SPEC §5.2), install-auth — заголовком.
      const url = `${apiBase().replace(/^http/, 'ws')}${wsRoutes.live.path}?${new URLSearchParams({ pool, token: mint })}`
      ws = new RnWebSocket(url, undefined, install ? { headers: { [INSTALL_HEADER]: install } } : undefined)
      const s = ws
      sock.send = () => { if (s.readyState === WebSocket.OPEN) s.send('ping') } // любой текстовый кадр держит поток
      ws.onmessage = (e) => { if (!closed) onMessage(e.data) }
      ws.onclose = close
      ws.onerror = close
    })
    .catch(close)
  return close
}

/**
 * Живой поток пула X-Ray (§4.6): открывается, когда известен pool (после рендера шапки),
 * закрывается при размонтировании и через 10 мин без касаний карточки (touch).
 */
export function useLiveStream(pool: string | undefined, mint: string) {
  const [state, dispatch] = useReducer(reduceLive, LIVE_EMPTY)
  const touch = useRef<() => void>(() => {})
  useEffect(() => {
    dispatch({ type: 'reset' }) // другой пул (шторка переиспользует карточку) — старые данные не показываем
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
