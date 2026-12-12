import { extractEntities, type EntityInput } from '@scry/shared'

import { ellipsify } from '../../../lib/format'
import { type Decision, payloadText, type PayloadLike } from './overlay-flow'

/** Какое состояние шторки рисуем (макеты SheetLoading/Ocr/Found/Tx/Empty/NotFound/Offline). */
export type SheetKind = 'ocr' | 'loading' | 'result' | 'choose' | 'tx' | 'empty' | 'notfound' | 'offline' | 'error'

type PendingPayload = (PayloadLike & { imageUri?: string | null }) | null | undefined

/** Сетевой сбой fetch в RN — TypeError; ответ сервера (ApiClientError) сюда не попадает. */
export const isOffline = (e: unknown) => e instanceof TypeError

/** payload === null — запуск без данных; undefined — payload ещё не пришёл (скелет с первого кадра, без задержки). */
export function sheetKind(i: { payload: PendingPayload; decision?: Decision; error?: unknown; hasFrame: boolean }): SheetKind {
  if (i.hasFrame) return 'result'
  if (i.error) return isOffline(i.error) ? 'offline' : 'error'
  const d = i.decision
  if (d) {
    if (d.kind === 'open') return 'result'
    if (d.kind === 'choose') return d.hint ? 'tx' : 'choose'
    return d.hint ? 'notfound' : 'empty'
  }
  if (i.payload === null) return 'empty'
  return i.payload?.imageUri ? 'ocr' : 'loading'
}

/** Проявление результата за линией скана, `p` 0..1 (CSS макета: clamp(0, (p - 0.975) * 40, 1) и т. д.). */
const clamp01 = (x: number) => {
  'worklet'
  return Math.min(1, Math.max(0, x))
}
// 'worklet': вызываются из useAnimatedStyle на UI-потоке.
export const revealOpacity = {
  /** подпись «Scanning» гаснет к концу прохода */
  scanning: (p: number) => {
    'worklet'
    return clamp01((1 - p) * 40)
  },
  /** поля шапки результата (цена, бейдж) появляются в самом конце */
  fields: (p: number) => {
    'worklet'
    return clamp01((p - 0.975) * 40)
  },
  /** линия под шапкой */
  line: (p: number) => {
    'worklet'
    return clamp01(p * 30)
  },
}

/** s-scan макета: 0–13% цикла 9 с стоит, 13–36% идёт 0→1 — один проход проявления, 2.07 с. */
export const REVEAL_MS = 2070

const entityLabel = (e: EntityInput | ReturnType<typeof extractEntities>[number]): string | null => {
  switch (e.kind) {
    case 'address': return ellipsify(e.value, 4)
    case 'ticker': return `$${e.symbol}`
    case 'truncated': return `${e.prefix}...${e.suffix}`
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
  if (p?.text) return { titleKey: 'overlay.src.selection', glyph: '–', chars: p.text.length }
  return { titleKey: 'overlay.src.screen', glyph: '–' }
}
