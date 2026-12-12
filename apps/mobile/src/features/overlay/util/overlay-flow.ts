import { extractEntities, toEntityInputs, type ExtractedEntity, type I18n, type ResolveResponse, type RouteBody } from '@scry/shared'

import type { LaunchPayload } from '../../../../modules/scry-native'

type ResolveRequest = RouteBody<'resolve'>

/** Поля LaunchPayload, нужные потоку (из util импортируем только типы native, без рантайм-кода). */
export type PayloadLike = Pick<LaunchPayload, 'text' | 'entity' | 'screen'>

/** Экран, на который ведёт кандидат; каждый вид — свой X-Ray; rwa приходит из экрана тикера, query = символ (A-44). */
export type Target =
  | { kind: 'token'; mint: string; symbol: string | null; name: string | null }
  | { kind: 'wallet'; address: string; token?: string; postTs?: string; postTimes?: string[] }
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
export function buildResolve(p: PayloadLike, extraText = '', now?: Date): { req: ResolveRequest; postTs?: string; postTimes?: string[] } | null {
  const text = [payloadText(p), extraText].filter(Boolean).join('\n')
  const extracted = extractEntities(text)
  // Тап по чипу (entity) — единственная сущность; текст экрана даёт только контекст тикеров.
  const entities = p.entity ? [p.entity] : toEntityInputs(extracted).slice(0, 50)
  if (!entities.length) return null
  const contextTickers = [...new Set(extracted.flatMap((e) => (e.kind === 'ticker' ? [e.symbol] : [])))].slice(0, MAX_CONTEXT)
  const hasTruncated = entities.some((e) => e.kind === 'truncated')
  const postTimes = postTimeCandidates(extracted, now)
  return {
    req: { entities, ...(hasTruncated && contextTickers.length ? { contextTickers } : {}) },
    ...(postTimes.length ? { postTs: postTimes[0], postTimes } : {}),
  }
}

/** payload → запрос resolve; null — сущностей нет. */
export const buildResolveRequest = (p: PayloadLike, extraText = ''): ResolveRequest | null => buildResolve(p, extraText)?.req ?? null

const REL_MS = { m: 60_000, min: 60_000, h: 3_600_000, hr: 3_600_000, d: 86_400_000 } as const

// ponytail: форматы времени дублируют TIME_RES в packages/shared/src/entities.ts; при новом формате там — добавить и сюда.
/** Сырое время поста из текста («12:41», «2h», «вчера») → ISO; null — не разобрали. «HH:MM» — сегодня по локальному времени, а если оно в будущем, то вчера. */
export function parsePostTime(raw: string, now: Date = new Date()): string | null {
  const hm = /^(\d{1,2}):(\d{2})$/.exec(raw)
  if (hm) {
    const d = new Date(now)
    d.setHours(Number(hm[1]), Number(hm[2]), 0, 0)
    if (d > now) d.setDate(d.getDate() - 1)
    return d.toISOString()
  }
  const rel = /^(\d+)\s?(m|min|h|hr|d)$/i.exec(raw)
  if (rel) return new Date(now.getTime() - Number(rel[1]) * REL_MS[rel[2]!.toLowerCase() as keyof typeof REL_MS]).toISOString()
  if (/^(вчера|yesterday)$/i.test(raw)) return new Date(now.getTime() - REL_MS.d).toISOString()
  return null
}

/** Все разобранные времена поста без дублей, в порядке появления — кандидаты для чипов (§5.6 п.5). */
export function postTimeCandidates(entities: ExtractedEntity[], now?: Date): string[] {
  const out = new Set<string>()
  for (const e of entities) if (e.kind === 'post_time') { const ts = parsePostTime(e.value, now); if (ts) out.add(ts) }
  return [...out]
}

/** Первое время поста среди извлечённых сущностей. */
export const postTimeIn = (entities: ExtractedEntity[], now?: Date): string | undefined => postTimeCandidates(entities, now)[0]

/** Ручной ввод: форматы parsePostTime («12:41», «2h», «вчера») или «YYYY-MM-DD HH:MM» (локально); будущее и мусор → null. */
export function parseManualPostTime(raw: string, now: Date = new Date()): string | null {
  const s = raw.trim()
  const iso = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/.exec(s)
  const d = iso ? new Date(+iso[1]!, +iso[2]! - 1, +iso[3]!, +iso[4]!, +iso[5]!) : null
  const ts = d && !Number.isNaN(d.getTime()) ? d.toISOString() : parsePostTime(s, now)
  return ts && new Date(ts) <= now ? ts : null
}

/** То же из сырого текста. */
export const postTimeOf = (text: string, now?: Date) => postTimeIn(extractEntities(text), now)

export const targetKey = (t: Target) =>
  t.kind === 'token' ? `t:${t.mint}` : t.kind === 'wallet' ? `w:${t.address}` : t.kind === 'rwa' ? `r:${t.query}` : `k:${t.symbol}`

/** Ответ resolve → список целей без дублей. pool → base token, tx → вовлечённые минты (candidates = минты). */
export function targetsOf(req: ResolveRequest, res: ResolveResponse, postTs?: string, postTimes?: string[]): Target[] {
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
  const all = [...out.values()]
  // Кошелёк несёт токен, если в выделении ровно один токен-кандидат, и время поста (Post-Time Alignment).
  const tokens = all.filter((x) => x.kind === 'token')
  const token = tokens.length === 1 ? tokens[0]!.mint : undefined
  return all.map((x) => (x.kind === 'wallet' ? { ...x, ...(token ? { token } : {}), ...(postTs ? { postTs } : {}), ...(postTimes?.length ? { postTimes } : {}) } : x))
}

/** Одна цель — сразу карточка, несколько — выбор, ни одной — подсказка (hint сервера у unknown). */
export function decide(targets: Target[], res?: ResolveResponse): Decision {
  const [first] = targets
  if (!first) return { kind: 'empty', hint: res?.results.find((r) => r.type === 'unknown' && r.hint)?.hint }
  return targets.length === 1 ? { kind: 'open', target: first } : { kind: 'choose', targets }
}
