import { extractEntities, type EntityInput } from '@scry/shared'

import type { LaunchSource } from '../../../../modules/scry-native'
import { ELLIPSIS, ellipsify } from '../../../lib/format'
import { type Decision, payloadText, type PayloadLike } from './overlay-flow'

/** Какое состояние шторки рисуем (макеты SheetLoading/Ocr/Found/Tx/Empty/NotFound/Offline). */
export type SheetKind = 'ocr' | 'loading' | 'result' | 'choose' | 'tx' | 'empty' | 'notfound' | 'offline' | 'error'

type PendingPayload = (PayloadLike & { imageUri?: string | null; source?: LaunchSource }) | null | undefined

/** Сетевой сбой fetch в RN — TypeError «Network request failed»; ответ сервера (ApiClientError) сюда не попадает. */
export const isOffline = (e: unknown) => e instanceof TypeError && /network request/i.test(e.message)

/** hint resolve без кандидатов: «не найдено» (ticker_not_found, not_found, truncated_none) — повтор; *_unavailable и failed — ошибка с повтором; остальное — пустое состояние с текстом hint. */
const NOT_FOUND_HINTS = new Set(['resolve.ticker_not_found', 'resolve.not_found', 'resolve.truncated_none'])
const FAILED_HINT = /^resolve\.(failed|\w+_unavailable)$/

/** payload === null — запуск без данных; undefined — payload ещё не пришёл (скелет с первого кадра, без задержки). */
export function sheetKind(i: { payload: PendingPayload; decision?: Decision; error?: unknown; hasFrame: boolean }): SheetKind {
  if (i.hasFrame) return 'result'
  if (i.error) return isOffline(i.error) ? 'offline' : 'error'
  const d = i.decision
  if (d) {
    if (d.kind === 'open') return 'result'
    if (d.kind === 'choose') return d.hint ? 'tx' : 'choose'
    if (d.hint && NOT_FOUND_HINTS.has(d.hint.key)) return 'notfound'
    return d.hint && FAILED_HINT.test(d.hint.key) ? 'error' : 'empty'
  }
  if (i.payload === null) return 'empty'
  return i.payload?.imageUri ? 'ocr' : 'loading'
}

/** Линия скана гаснет к концу прохода, `p` 0..1 (CSS макета: clamp(0, (1 - p) * 40, 1)). */
const clamp01 = (x: number) => {
  'worklet'
  return Math.min(1, Math.max(0, x))
}
// 'worklet': вызывается из useAnimatedStyle на UI-потоке.
export const revealOpacity = {
  /** подпись «Scanning» гаснет к концу прохода */
  scanning: (p: number) => {
    'worklet'
    return clamp01((1 - p) * 40)
  },
}

/** s-scan макета: 0–13% цикла 9 с стоит, 13–36% идёт 0→1 — один проход проявления, 2.07 с. */
export const REVEAL_MS = 2070

const entityLabel = (e: EntityInput | ReturnType<typeof extractEntities>[number]): string | null => {
  switch (e.kind) {
    case 'address': return ellipsify(e.value)
    case 'ticker': return `$${e.symbol}`
    case 'truncated': return `${e.prefix}${ELLIPSIS}${e.suffix}`
    case 'link': return e.url.replace(/^\w+:\/\/(www\.)?/, '')
    default: return null
  }
}

/** Что известно о цели до ответа сервера: подпись для шапки скелета (null — ничего не выбрано явно). */
export function pendingLabel(p: PendingPayload): string | null {
  if (!p) return null
  if (p.entity) return entityLabel(p.entity)
  for (const e of extractEntities(payloadText(p))) {
    const l = entityLabel(e)
    if (l) return l
  }
  return null
}

/** Шапка состояний без цели: скриншот / выделение / экран; chars — число символов выделения. */
export function sourceHeader(p: PendingPayload): { titleKey: string; glyph: string; chars?: number } {
  if (p?.imageUri) return { titleKey: 'overlay.src.screenshot', glyph: '▣' }
  if (p?.source === 'tile' || p?.source === 'clipboard') return { titleKey: 'overlay.src.clipboard', glyph: '–', chars: p.text?.length }
  if (p?.text) return { titleKey: 'overlay.src.selection', glyph: '–', chars: p.text.length }
  return { titleKey: 'overlay.src.screen', glyph: '–' }
}
