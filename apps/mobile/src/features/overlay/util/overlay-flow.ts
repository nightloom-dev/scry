import { extractEntities, toEntityInputs, type EntityInput, type ResolveResponse, type RouteBody } from '@scry/shared'

type ResolveRequest = RouteBody<'resolve'>

/** Поля LaunchPayload, нужные потоку (структурный тип: модуль native из util не импортируем). */
export type PayloadLike = {
  text?: string
  entity?: EntityInput
  screen?: { texts: { text: string }[] }
}

/** Экран, на который ведёт кандидат; token → XRay токена, остальное — заглушки до scry-0ow.9. */
export type Target =
  | { kind: 'token'; mint: string; symbol: string | null; name: string | null }
  | { kind: 'wallet'; address: string }
  | { kind: 'ticker'; symbol: string }

export type Decision =
  | { kind: 'open'; target: Target }
  | { kind: 'choose'; targets: Target[] }
  | { kind: 'empty' }

const MAX_CONTEXT = 10

/** Текст для разбора: выделение/шаринг, иначе тексты экрана ассистента (§4.3.1 п.6). */
export function payloadText(p: PayloadLike): string {
  return p.text ?? p.screen?.texts.map((s) => s.text).join('\n') ?? ''
}

/** payload → запрос resolve; null — сущностей нет, сеть не нужна. Текст на сервер не уходит (§4.4). */
export function buildResolveRequest(p: PayloadLike, extraText = ''): ResolveRequest | null {
  const text = [payloadText(p), extraText].filter(Boolean).join('\n')
  const extracted = extractEntities(text)
  const entities = [...(p.entity ? [p.entity] : []), ...toEntityInputs(extracted)].slice(0, 50)
  if (!entities.length) return null
  const contextTickers = [...new Set(extracted.flatMap((e) => (e.kind === 'ticker' ? [e.symbol] : [])))].slice(0, MAX_CONTEXT)
  const hasTruncated = entities.some((e) => e.kind === 'truncated')
  return { entities, ...(hasTruncated && contextTickers.length ? { contextTickers } : {}) }
}

export const targetKey = (t: Target) => (t.kind === 'token' ? `t:${t.mint}` : t.kind === 'wallet' ? `w:${t.address}` : `k:${t.symbol}`)

/** Ответ resolve → список целей без дублей; pool/tx/unknown в шторке не показываем. */
export function targetsOf(req: ResolveRequest, res: ResolveResponse): Target[] {
  const out = new Map<string, Target>()
  for (const r of res.results) {
    let found: Target[] = []
    if (r.type === 'token') found = r.candidates.map((c) => ({ kind: 'token', mint: c.address, symbol: c.symbol, name: c.name }))
    else if (r.type === 'wallet' && r.candidates[0]) found = [{ kind: 'wallet', address: r.candidates[0].address }]
    else if (r.type === 'ticker') {
      const e = req.entities[r.index]
      const symbol = r.candidates[0]?.symbol ?? (e?.kind === 'ticker' ? e.symbol : null)
      if (symbol) found = [{ kind: 'ticker', symbol }]
    }
    for (const x of found) out.set(targetKey(x), x)
  }
  return [...out.values()]
}

/** Одна цель — сразу карточка, несколько — выбор, ни одной — подсказка. */
export function decide(targets: Target[]): Decision {
  const [first] = targets
  if (!first) return { kind: 'empty' }
  return targets.length === 1 ? { kind: 'open', target: first } : { kind: 'choose', targets }
}
