import { wsRoutes } from '@scry/shared'
import { useEffect, useReducer, useRef } from 'react'

import { apiBase, apiEnv, INSTALL_TOKEN_KEY } from '@/lib/api/client'
import { liveMockMessages } from '@/lib/api/fixtures'
import { secureTokenStore } from '@/lib/api/secure-store'
import { LIVE_EMPTY, openLive, parseLive, reduceLive } from '../util/live-stream'

const MOCK_TICK_MS = 1500

/** Подключение: мок — таймер по фикстуре, иначе WS `/v1/live?pool=&token=`. Возвращает отписку. */
function connect(pool: string, onMessage: (raw: unknown) => void): () => void {
  if (apiEnv.mock) {
    let i = 0
    // tx уникален на каждом круге: он ключ строки ленты.
    const id = setInterval(() => {
      const m = liveMockMessages[i % liveMockMessages.length]!
      onMessage(m.type === 'trade' ? { ...m, tx: `${m.tx}-${i}` } : m)
      i++
    }, MOCK_TICK_MS)
    return () => clearInterval(id)
  }
  let ws: WebSocket | undefined
  let closed = false
  void secureTokenStore.get(INSTALL_TOKEN_KEY).then((token) => {
    if (closed) return
    // ponytail: контракт не говорит, как передать install-токен в WS; шлём query `token=` (artem подтвердит).
    const q = new URLSearchParams({ pool, ...(token ? { token } : {}) }).toString()
    ws = new WebSocket(`${apiBase().replace(/^http/, 'ws')}${wsRoutes.live.path}?${q}`)
    ws.onmessage = (e) => onMessage(e.data)
  })
  return () => {
    closed = true
    ws?.close()
  }
}

/**
 * Живой поток пула X-Ray (§4.6): открывается, когда известен pool (после рендера шапки),
 * закрывается при размонтировании и через 10 мин без касаний карточки (touch).
 */
export function useLiveStream(pool: string | undefined) {
  const [state, dispatch] = useReducer(reduceLive, LIVE_EMPTY)
  const touch = useRef<() => void>(() => {})
  useEffect(() => {
    if (!pool) return
    const live = openLive(() => connect(pool, (raw) => { const m = parseLive(raw); if (m) dispatch(m) }))
    touch.current = live.touch
    return live.close
  }, [pool])
  return { state, touch: () => touch.current() }
}
