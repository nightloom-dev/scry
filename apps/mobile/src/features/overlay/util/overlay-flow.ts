import { extractEntities, toEntityInputs, type I18n, type ResolveResponse, type RouteBody } from '@scry/shared'

import type { RecentScan } from '@/lib/recent-scans'
import { postTimeCandidates } from '../../xray/util/post-time'
import type { LaunchPayload } from '../../../../modules/scry-native'

type ResolveRequest = RouteBody<'resolve'>

/** LaunchPayload fields the flow needs (util imports only native types, no runtime code). */
export type PayloadLike = Pick<LaunchPayload, 'text' | 'entity' | 'screen'>

/** Screen a candidate leads to; every kind has its own X-Ray; rwa comes from the ticker screen, query = symbol. */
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

/** Text to parse: selection/share, otherwise the assistant screen texts. */
export function payloadText(p: PayloadLike): string {
  return p.text ?? p.screen?.texts.map((s) => s.text).join('\n') ?? ''
}

/** payload → resolve request; null means no entities, no network needed. The text never goes to the server. */
export function buildResolve(p: PayloadLike, extraText = '', now?: Date): { req: ResolveRequest; postTimes?: string[] } | null {
  const text = [payloadText(p), extraText].filter(Boolean).join('\n')
  const extracted = extractEntities(text)
  // A chip tap (entity) is the only entity; screen text only provides ticker context.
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

/** payload → resolve request; null means no entities. */
export const buildResolveRequest = (p: PayloadLike, extraText = ''): ResolveRequest | null => buildResolve(p, extraText)?.req ?? null

export const targetKey = (t: Target) =>
  t.kind === 'token' ? `t:${t.mint}` : t.kind === 'wallet' ? `w:${t.address}` : t.kind === 'rwa' ? `r:${t.query}` : `k:${t.symbol}`

/** Target → recent scans record (and back): the vocabulary shared by the sheet and the Scan tab. */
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

/** resolve response → deduplicated list of targets. pool → base token, tx → involved mints (candidates = mints). */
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
      // hint without candidates (ticker_not_found, market_data_unavailable): nothing to open, decide shows the hint
      // The card is for the ticker as written: the first candidate can carry another symbol (ICE → ICEx).
      const symbol = input?.kind === 'ticker' ? (r.candidates.length || !r.hint ? input.symbol : null) : (r.candidates[0]?.symbol ?? null)
      if (symbol) found = [{ kind: 'ticker', symbol }]
    }
    for (const x of found) out.set(targetKey(x), x)
  }
  // "$ICE … <address of ICE>": the address already names the token, so its ticker is not a second choice.
  const named = new Set([...out.values()].flatMap((x) => (x.kind === 'token' && x.symbol ? [x.symbol.toLowerCase()] : [])))
  const all = [...out.values()].filter((x) => !(x.kind === 'ticker' && named.has(x.symbol.toLowerCase())))
  // A wallet carries a token when the selection has exactly one token candidate, plus post-time candidates (the user confirms).
  const tokens = all.filter((x) => x.kind === 'token')
  const token = tokens.length === 1 ? tokens[0]!.mint : undefined
  return all.map((x) => (x.kind === 'wallet' ? { ...x, ...(token ? { token } : {}), ...(postTimes?.length ? { postTimes } : {}) } : x))
}

/** One target opens the card, several give a choice, none gives a hint (the server hint on any result). */
export function decide(targets: Target[], res?: ResolveResponse): Decision {
  const [first] = targets
  if (!first) return { kind: 'empty', hint: res?.results.find((r) => r.hint)?.hint }
  // For tx we show "this is a transaction" with the involved mints: a choice with a hint title even for a single target
  const txHint = res?.results.find((r) => r.type === 'tx' && r.hint && r.candidates.length)?.hint
  if (txHint) return { kind: 'choose', targets, hint: txHint }
  return targets.length === 1 ? { kind: 'open', target: first } : { kind: 'choose', targets }
}

/** Sheet "back" (ADR-0009): stack not empty → pop, otherwise close. */
export function routeBack(canPop: boolean, pop: () => void, close: () => void) {
  if (canPop) pop()
  else close()
}

/** Boundaries resolve calls out to (the only things replaced in tests). */
export type ResolveDeps = {
  recognize: (imageUri: string) => Promise<{ text: string }[]>
  ensureInstall: () => Promise<unknown>
  resolve: (req: ResolveRequest) => Promise<ResolveResponse>
}

/**
 * Native deletes the image copy after OCR, so OCR runs once per imageUri (promise cache in `ocrCache`),
 * and a resolve retry after a network failure reuses the recognized text: recognizeText is not called again.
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
  // Cold start through the sheet: the install token must exist before resolve; the error is not swallowed, it becomes the error state.
  await deps.ensureInstall()
  const res = await deps.resolve(req)
  return decide(targetsOf(req, res, postTimes), res)
}
