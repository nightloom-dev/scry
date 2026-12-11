import { extractEntities, toEntityInputs, type I18n, type ResolveResponse, type RouteBody } from '@scry/shared'

import type { LaunchPayload } from '../../../../modules/scry-native'

type ResolveRequest = RouteBody<'resolve'>

/** Поля LaunchPayload, нужные потоку (из util импортируем только типы native, без рантайм-кода). */
export type PayloadLike = Pick<LaunchPayload, 'text' | 'entity' | 'screen'>

/** Экран, на который ведёт кандидат; каждый вид — свой X-Ray; rwa приходит из экрана тикера (rwaId). */
export type Target =
  | { kind: 'token'; mint: string; symbol: string | null; name: string | null }
  | { kind: 'wallet'; address: string }
  | { kind: 'ticker'; symbol: string }
  | { kind: 'rwa'; query: string }

export type Decision =
  | { kind: 'open'; target: Target }
  | { kind: 'choose'; targets: Target[] }
  | { kind: 'empty'; hint?: I18n }

const MAX_CONTEXT = 10

/** Текст для разбора: выделение/шаринг, иначе тексты экрана ассистента (§4.3.1 п.6). */
export function payloadText(p: PayloadLike): string {
  return p.text ?? p.screen?.texts.map((s) => s.text).join('\n') ?? ''
}

/** payload → запрос resolve; null — сущностей нет, сеть не нужна. Текст на сервер не уходит (§4.4). */
export function buildResolveRequest(p: PayloadLike, extraText = ''): ResolveRequest | null {
  const text = [payloadText(p), extraText].filter(Boolean).join('\n')
  const extracted = extractEntities(text)
  // Тап по чипу (entity) — единственная сущность; текст экрана даёт только контекст тикеров.
  const entities = p.entity ? [p.entity] : toEntityInputs(extracted).slice(0, 50)
  if (!entities.length) return null
  const contextTickers = [...new Set(extracted.flatMap((e) => (e.kind === 'ticker' ? [e.symbol] : [])))].slice(0, MAX_CONTEXT)
  const hasTruncated = entities.some((e) => e.kind === 'truncated')
  return { entities, ...(hasTruncated && contextTickers.length ? { contextTickers } : {}) }
}

export const targetKey = (t: Target) =>
  t.kind === 'token' ? `t:${t.mint}` : t.kind === 'wallet' ? `w:${t.address}` : t.kind === 'rwa' ? `r:${t.query}` : `k:${t.symbol}`

/** Ответ resolve → список целей без дублей. pool → base token, tx → вовлечённые минты (candidates = минты). */
export function targetsOf(req: ResolveRequest, res: ResolveResponse): Target[] {
  const out = new Map<string, Target>()
  for (const r of res.results) {
    const input = req.entities[r.index]
    let found: Target[] = []
    if (r.type === 'token' || r.type === 'pool' || r.type === 'tx') {
      found = r.candidates.map((c) => ({ kind: 'token', mint: c.address, symbol: c.symbol, name: c.name }))
    } else if (r.type === 'wallet') {
      const address = r.candidates[0]?.address ?? (input?.kind === 'address' ? input.value : undefined)
      if (address) found = [{ kind: 'wallet', address }]
    } else if (r.type === 'ticker') {
      const symbol = r.candidates[0]?.symbol ?? (input?.kind === 'ticker' ? input.symbol : null)
      if (symbol) found = [{ kind: 'ticker', symbol }]
    }
    for (const x of found) out.set(targetKey(x), x)
  }
  return [...out.values()]
}

/** Одна цель — сразу карточка, несколько — выбор, ни одной — подсказка (hint сервера у unknown). */
export function decide(targets: Target[], res?: ResolveResponse): Decision {
  const [first] = targets
  if (!first) return { kind: 'empty', hint: res?.results.find((r) => r.type === 'unknown' && r.hint)?.hint }
  return targets.length === 1 ? { kind: 'open', target: first } : { kind: 'choose', targets }
}
