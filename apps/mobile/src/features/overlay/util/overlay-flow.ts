import { extractEntities, toEntityInputs, type I18n, type ResolveResponse, type RouteBody } from '@scry/shared'

import type { RecentScan } from '@/lib/recent-scans'
import { postTimeCandidates } from '../../xray/util/post-time'
import type { LaunchPayload } from '../../../../modules/scry-native'

type ResolveRequest = RouteBody<'resolve'>

/** Поля LaunchPayload, нужные потоку (из util импортируем только типы native, без рантайм-кода). */
export type PayloadLike = Pick<LaunchPayload, 'text' | 'entity' | 'screen'>

/** Экран, на который ведёт кандидат; каждый вид — свой X-Ray; rwa приходит из экрана тикера, query = символ (A-44). */
export type Target =
  | { kind: 'token'; mint: string; symbol: string | null; name: string | null }
  | { kind: 'wallet'; address: string; token?: string; postTimes?: string[] }
  | { kind: 'ticker'; symbol: string }
  | { kind: 'rwa'; query: string }

export type Decision =
  | { kind: 'open'; target: Target }
  | { kind: 'choose'; targets: Target[]; hint?: I18n }
  | { kind: 'empty'; hint?: I18n }

const MAX_CONTEXT = 10

/** Текст для разбора: выделение/шаринг, иначе тексты экрана ассистента (§4.3.1 п.6). */
export function payloadText(p: PayloadLike): string {
  return p.text ?? p.screen?.texts.map((s) => s.text).join('\n') ?? ''
}

/** payload → запрос resolve; null — сущностей нет, сеть не нужна. Текст на сервер не уходит (§4.4). */
export function buildResolve(p: PayloadLike, extraText = '', now?: Date): { req: ResolveRequest; postTimes?: string[] } | null {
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
    ...(postTimes.length ? { postTimes } : {}),
  }
}

/** payload → запрос resolve; null — сущностей нет. */
export const buildResolveRequest = (p: PayloadLike, extraText = ''): ResolveRequest | null => buildResolve(p, extraText)?.req ?? null

export const targetKey = (t: Target) =>
  t.kind === 'token' ? `t:${t.mint}` : t.kind === 'wallet' ? `w:${t.address}` : t.kind === 'rwa' ? `r:${t.query}` : `k:${t.symbol}`

/** Цель → запись недавних сканов (и обратно): общий словарь шторки и вкладки Scan. */
export function scanOf(x: Target): Omit<RecentScan, 'at'> {
  switch (x.kind) {
    case 'token': return { kind: 'token', id: x.mint, ...(x.symbol ? { symbol: x.symbol } : {}), ...(x.name ? { name: x.name } : {}) }
    case 'wallet': return { kind: 'wallet', id: x.address }
    case 'ticker': return { kind: 'ticker', id: x.symbol }
    case 'rwa': return { kind: 'rwa', id: x.query }
  }
}
export function targetOfScan(s: RecentScan): Target {
  switch (s.kind) {
    case 'token': return { kind: 'token', mint: s.id, symbol: s.symbol ?? null, name: s.name ?? null }
    case 'wallet': return { kind: 'wallet', address: s.id }
    case 'ticker': return { kind: 'ticker', symbol: s.id }
    case 'rwa': return { kind: 'rwa', query: s.id }
  }
}

/** Ответ resolve → список целей без дублей. pool → base token, tx → вовлечённые минты (candidates = минты). */
export function targetsOf(req: ResolveRequest, res: ResolveResponse, postTimes?: string[]): Target[] {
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
      // hint без кандидатов (ticker_not_found, market_data_unavailable) — нечего открывать, подсказку покажет decide
      const symbol = r.candidates[0]?.symbol ?? (input?.kind === 'ticker' && !r.hint ? input.symbol : null)
      if (symbol) found = [{ kind: 'ticker', symbol }]
    }
    for (const x of found) out.set(targetKey(x), x)
  }
  const all = [...out.values()]
  // Кошелёк несёт токен, если в выделении ровно один токен-кандидат, и кандидатов времени поста (подтверждает пользователь, §5.6 п.5).
  const tokens = all.filter((x) => x.kind === 'token')
  const token = tokens.length === 1 ? tokens[0]!.mint : undefined
  return all.map((x) => (x.kind === 'wallet' ? { ...x, ...(token ? { token } : {}), ...(postTimes?.length ? { postTimes } : {}) } : x))
}

/** Одна цель — сразу карточка, несколько — выбор, ни одной — подсказка (hint сервера у любого результата). */
export function decide(targets: Target[], res?: ResolveResponse): Decision {
  const [first] = targets
  if (!first) return { kind: 'empty', hint: res?.results.find((r) => r.hint)?.hint }
  // §5.4.4: для tx показывается «это транзакция» вместе с вовлечёнными минтами — выбор с заголовком-hint даже при одной цели
  const txHint = res?.results.find((r) => r.type === 'tx' && r.hint && r.candidates.length)?.hint
  if (txHint) return { kind: 'choose', targets, hint: txHint }
  return targets.length === 1 ? { kind: 'open', target: first } : { kind: 'choose', targets }
}

/** «Назад» шторки (ADR-0009): стек не пуст → pop, иначе закрыть. */
export function routeBack(canPop: boolean, pop: () => void, close: () => void) {
  if (canPop) pop()
  else close()
}

/** Границы, которые резолв дёргает наружу (в тестах подменяются только они). */
export type ResolveDeps = {
  recognize: (imageUri: string) => Promise<{ text: string }[]>
  ensureInstall: () => Promise<unknown>
  resolve: (req: ResolveRequest) => Promise<ResolveResponse>
}

/**
 * Натив удаляет копию картинки после OCR, поэтому OCR выполняется один раз на imageUri (кэш промиса в `ocrCache`),
 * а повтор resolve при сбое сети берёт готовый текст — recognizeText повторно не зовём.
 */
export async function resolvePayload(
  p: PayloadLike & { imageUri?: string | null },
  deps: ResolveDeps,
  ocrCache: Map<string, Promise<string>>,
): Promise<Decision> {
  let ocr = ''
  if (p.imageUri) {
    let job = ocrCache.get(p.imageUri)
    if (!job) {
      job = deps.recognize(p.imageUri).then((blocks) => blocks.map((b) => b.text).join('\n'))
      ocrCache.set(p.imageUri, job)
    }
    ocr = await job
  }
  const built = buildResolve(p, ocr)
  if (!built) return { kind: 'empty' }
  const { req, postTimes } = built
  // Холодный старт через шторку: install-токен должен быть до resolve; ошибку не глотаем → error-состояние.
  await deps.ensureInstall()
  const res = await deps.resolve(req)
  return decide(targetsOf(req, res, postTimes), res)
}
