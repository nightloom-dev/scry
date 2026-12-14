import { extractEntities, type EntityInput } from '@scry/shared'

import type { LaunchSource } from '../../../../modules/scry-native'
import { ELLIPSIS, ellipsify } from '../../../lib/format'
import { type Decision, payloadText, type PayloadLike } from './overlay-flow'

/** Which sheet state to draw (SheetLoading/Ocr/Found/Tx/Empty/NotFound/Offline). */
export type SheetKind = 'ocr' | 'loading' | 'result' | 'choose' | 'tx' | 'empty' | 'notfound' | 'offline' | 'error'

type PendingPayload = (PayloadLike & { imageUri?: string | null; source?: LaunchSource }) | null | undefined

/** A fetch network failure in RN is a TypeError "Network request failed"; a server response (ApiClientError) never lands here. */
export const isOffline = (e: unknown) => e instanceof TypeError && /network request/i.test(e.message)

/** resolve hint without candidates: "not found" (ticker_not_found, not_found, truncated_none) means retry; *_unavailable and failed are an error with retry; anything else is an empty state with the hint text. */
const NOT_FOUND_HINTS = new Set(['resolve.ticker_not_found', 'resolve.not_found', 'resolve.truncated_none'])
const FAILED_HINT = /^resolve\.(failed|\w+_unavailable)$/

/** payload === null: launched without data; undefined: the payload has not arrived yet (skeleton from the first frame, no delay). */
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

/** The scan line fades toward the end of the pass, `p` is 0..1. */
const clamp01 = (x: number) => {
  'worklet'
  return Math.min(1, Math.max(0, x))
}
// 'worklet': called from useAnimatedStyle on the UI thread.
export const revealOpacity = {
  /** the "Scanning" label fades toward the end of the pass */
  scanning: (p: number) => {
    'worklet'
    return clamp01((1 - p) * 40)
  },
}

/** One reveal pass takes 2.07 s. */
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

/** What is known about the target before the server responds: label for the skeleton header (null: nothing explicitly chosen). */
export function pendingLabel(p: PendingPayload): string | null {
  if (!p) return null
  if (p.entity) return entityLabel(p.entity)
  for (const e of extractEntities(payloadText(p))) {
    const l = entityLabel(e)
    if (l) return l
  }
  return null
}

/** Header for states without a target: screenshot / selection / screen; chars is the selection length. */
export function sourceHeader(p: PendingPayload): { titleKey: string; glyph: string; chars?: number } {
  if (p?.imageUri) return { titleKey: 'overlay.src.screenshot', glyph: '▣' }
  if (p?.source === 'tile' || p?.source === 'clipboard') return { titleKey: 'overlay.src.clipboard', glyph: '–', chars: p.text?.length }
  if (p?.text) return { titleKey: 'overlay.src.selection', glyph: '–', chars: p.text.length }
  return { titleKey: 'overlay.src.screen', glyph: '–' }
}
