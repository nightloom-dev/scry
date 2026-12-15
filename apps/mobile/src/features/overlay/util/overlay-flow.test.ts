import type { ResolveResponse, RouteBody } from '@scry/shared'
import { describe, expect, it, vi } from 'vitest'

import hints from '@scry/shared/fixtures/resolve.hints.json'
import { buildResolve, buildResolveRequest, decide, payloadText, resolvePayload, routeBack, targetsOf, type Target } from './overlay-flow'

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const WSOL = 'So11111111111111111111111111111111111111112'
const screen = (...texts: string[]) => ({ texts: texts.map((text) => ({ text, bounds: [0, 0, 0, 0] as [number, number, number, number] })), capturedAt: 0 })
const cand = (address: string, symbol: string | null = null) => ({ address, symbol, name: null, logoUrl: null, reserveUsd: null })

describe('buildResolveRequest', () => {
  it('address from text → entities without the text itself', () => {
    const req = buildResolveRequest({ text: `buy this ${USDC} now` })
    expect(req).toEqual({ entities: [{ kind: 'address', value: USDC }] })
    expect(JSON.stringify(req)).not.toContain('buy this')
  })
  it('tickers next to a truncated address → contextTickers', () => {
    const req = buildResolveRequest({ text: '$BONK EPjF...Dt1v' })
    expect(req?.entities.map((e: { kind: string }) => e.kind)).toEqual(['ticker', 'truncated'])
    expect(req?.contextTickers).toEqual(['BONK'])
  })
  it('no contextTickers without a truncated address', () => {
    expect(buildResolveRequest({ text: '$BONK' })?.contextTickers).toBeUndefined()
  })
  it('assistant entity is the only entity, the screen is not parsed', () => {
    const entity = { kind: 'ticker', symbol: 'WIF' } as const
    const req = buildResolveRequest({ entity, screen: screen(USDC) })
    expect(req?.entities).toEqual([entity])
  })
  it('truncated entity + $TICKER on screen → contextTickers', () => {
    const entity = { kind: 'truncated', prefix: 'EPjF', suffix: 'Dt1v' } as const
    const req = buildResolveRequest({ entity, screen: screen('look $BONK') })
    expect(req).toEqual({ entities: [entity], contextTickers: ['BONK'] })
  })
  it('no entities → null', () => {
    expect(buildResolveRequest({ text: 'hello world' })).toBeNull()
    expect(buildResolveRequest({})).toBeNull()
  })
  it('extra text (OCR) is appended', () => {
    expect(buildResolveRequest({}, USDC)?.entities).toHaveLength(1)
  })
  it('payloadText: text takes precedence over screen', () => {
    expect(payloadText({ text: 'a', screen: screen('b') })).toBe('a')
    expect(payloadText({ screen: screen('b', 'c') })).toBe('b\nc')
  })
})

describe('targetsOf + decide', () => {
  const req: RouteBody<'resolve'> = { entities: [{ kind: 'ticker', symbol: 'WIF' }, { kind: 'address', value: USDC }] }
  const res = (results: ResolveResponse['results']): ResolveResponse => ({ results })

  it('one token → open', () => {
    const t = targetsOf(req, res([{ index: 1, type: 'token', confidence: 'high', candidates: [cand(USDC, 'USDC')] }]))
    expect(decide(t)).toEqual({ kind: 'open', target: { kind: 'token', mint: USDC, symbol: 'USDC', name: null } })
  })
  it('several candidates → choose', () => {
    const t = targetsOf(req, res([{ index: 0, type: 'token', confidence: 'low', candidates: [cand(USDC), cand(WSOL)] }]))
    expect(decide(t).kind).toBe('choose')
  })
  it('duplicates collapse', () => {
    const r: ResolveResponse['results'][number] = { index: 0, type: 'token', confidence: 'high', candidates: [cand(USDC)] }
    expect(targetsOf(req, res([r, { ...r, index: 1 }]))).toHaveLength(1)
  })
  it('ticker takes the symbol from the input entity; wallet takes the first candidate', () => {
    const t = targetsOf(req, res([
      { index: 0, type: 'ticker', confidence: 'medium', candidates: [] },
      { index: 1, type: 'wallet', confidence: 'high', candidates: [cand(USDC)] },
    ]))
    expect(t).toEqual<Target[]>([{ kind: 'ticker', symbol: 'WIF' }, { kind: 'wallet', address: USDC }])
  })
  it('a ticker next to the address of the same token → open the token, no choice', () => {
    const r = res([
      { index: 0, type: 'ticker', confidence: 'medium', candidates: [cand(WSOL, 'WIFx'), cand(USDC, 'wif')] },
      { index: 1, type: 'token', confidence: 'high', candidates: [cand(USDC, 'wif')] },
    ])
    expect(decide(targetsOf(req, r), r)).toEqual({ kind: 'open', target: { kind: 'token', mint: USDC, symbol: 'wif', name: null } })
  })
  it('a ticker next to another token stays a choice and keeps the written symbol, not the first candidate', () => {
    const t = targetsOf(req, res([
      { index: 0, type: 'ticker', confidence: 'medium', candidates: [cand(WSOL, 'WIFx')] },
      { index: 1, type: 'token', confidence: 'high', candidates: [cand(USDC, 'USDC')] },
    ]))
    expect(t).toEqual<Target[]>([{ kind: 'ticker', symbol: 'WIF' }, { kind: 'token', mint: USDC, symbol: 'USDC', name: null }])
    expect(decide(t).kind).toBe('choose')
  })
  it('unknown/pool/tx → empty', () => {
    const t = targetsOf(req, res([{ index: 0, type: 'unknown', confidence: 'low', candidates: [cand(USDC)] }]))
    expect(decide(t)).toEqual({ kind: 'empty' })
  })
  it('pool → base token → open; tx with several mints → choose', () => {
    const pool = targetsOf(req, res([{ index: 1, type: 'pool', confidence: 'high', candidates: [cand(USDC, 'USDC')] }]))
    expect(decide(pool).kind).toBe('open')
    const tx = targetsOf(req, res([{ index: 1, type: 'tx', confidence: 'high', candidates: [cand(USDC), cand(WSOL)] }]))
    expect(decide(tx).kind).toBe('choose')
  })
  it('wallet without candidates → address from the input entity', () => {
    const t = targetsOf(req, res([{ index: 1, type: 'wallet', confidence: 'high', candidates: [] }]))
    expect(t).toEqual<Target[]>([{ kind: 'wallet', address: USDC }])
  })
  it('unknown with hint → empty with hint', () => {
    const hint = { key: 'resolve.not_found', params: {} }
    const r = res([{ index: 0, type: 'unknown', confidence: 'low', candidates: [], hint }])
    expect(decide(targetsOf(req, r), r)).toEqual({ kind: 'empty', hint })
  })
  describe('server hint (resolve.hints.json)', () => {
    const fx = hints as unknown as ResolveResponse
    const only = (type: string, key: string) => {
      const r = fx.results.find((x) => x.type === type && x.hint?.key === key)!
      const rq: RouteBody<'resolve'> = { entities: [{ kind: 'ticker', symbol: 'ZZZ' }] }
      return { r, rq, one: { results: [{ ...r, index: 0 }] } as ResolveResponse }
    }
    it.each(['resolve.ticker_not_found', 'resolve.market_data_unavailable'])('ticker %s without candidates → empty with hint', (key) => {
      const { r, rq, one } = only('ticker', key)
      expect(decide(targetsOf(rq, one), one)).toEqual({ kind: 'empty', hint: r.hint })
    })
    it('tx without candidates (signature not found) → empty with hint', () => {
      const { r, rq, one } = only('tx', 'resolve.transaction')
      const bare = { results: [{ ...one.results[0]!, candidates: [] }] }
      expect(decide(targetsOf(rq, bare), bare)).toEqual({ kind: 'empty', hint: r.hint })
    })
    it('tx with live mints still opens targets, the hint does not override', () => {
      const { rq, one } = only('tx', 'resolve.transaction')
      const targets = targetsOf(rq, one)
      expect(targets).toHaveLength(2)
      expect(decide(targets, one)).toEqual({ kind: 'choose', targets, hint: one.results[0]!.hint })
    })
    it('token + tx without candidates → open the token, no tx title', () => {
      const { one } = only('tx', 'resolve.transaction')
      const rq: RouteBody<'resolve'> = { entities: [{ kind: 'address', value: USDC }, { kind: 'link', url: 'x' } as never] }
      const r = res([
        { index: 0, type: 'token', confidence: 'high', candidates: [cand(USDC, 'USDC')] },
        { ...one.results[0]!, index: 1, candidates: [] },
      ])
      expect(decide(targetsOf(rq, r), r)).toEqual({ kind: 'open', target: { kind: 'token', mint: USDC, symbol: 'USDC', name: null } })
    })
    it('tx with one mint → choose with one target and a hint', () => {
      const { rq, one } = only('tx', 'resolve.transaction')
      const single = { results: [{ ...one.results[0]!, candidates: one.results[0]!.candidates.slice(0, 1) }] }
      const targets = targetsOf(rq, single)
      expect(decide(targets, single)).toEqual({ kind: 'choose', targets, hint: single.results[0]!.hint })
      expect(targets).toHaveLength(1)
    })
    it('ticker without hint and candidates (mock or filtered candidate) → ticker card', () => {
      const rq: RouteBody<'resolve'> = { entities: [{ kind: 'ticker', symbol: 'WIF' }] }
      const r = res([{ index: 0, type: 'ticker', confidence: 'low', candidates: [] }])
      expect(decide(targetsOf(rq, r), r)).toEqual({ kind: 'open', target: { kind: 'ticker', symbol: 'WIF' } })
    })
  })
  it('wallet carries the mint when there is a single token, plus the time candidates', () => {
    const t = targetsOf(req, res([
      { index: 0, type: 'token', confidence: 'high', candidates: [cand(WSOL)] },
      { index: 1, type: 'wallet', confidence: 'high', candidates: [cand(USDC)] },
    ]), ['2026-12-11T19:30:00.000Z'])
    expect(t[1]).toEqual({ kind: 'wallet', address: USDC, token: WSOL, postTimes: ['2026-12-11T19:30:00.000Z'] })
    const w = res([{ index: 1, type: 'wallet', confidence: 'high', candidates: [cand(USDC)] }])
    expect(targetsOf(req, w, ['a', 'b'])[0]).toMatchObject({ postTimes: ['a', 'b'] })
    const two = targetsOf(req, res([
      { index: 0, type: 'token', confidence: 'low', candidates: [cand(WSOL), cand(USDC)] },
      { index: 1, type: 'wallet', confidence: 'high', candidates: [cand(USDC)] },
    ]))
    expect(two.find((x) => x.kind === 'wallet')).toEqual({ kind: 'wallet', address: USDC })
  })
})

describe('buildResolve: time candidates', () => {
  it('all times without duplicates; postTs is not picked automatically', () => {
    const now = new Date(2026, 11, 11, 15, 0, 0)
    const b = buildResolve({ text: `${USDC} posted 2h ago, at 12:41, 2h` }, '', now)
    expect(b?.postTimes).toEqual([new Date(2026, 11, 11, 13, 0, 0).toISOString(), new Date(2026, 11, 11, 12, 41, 0).toISOString()])
    expect(b).not.toHaveProperty('postTs')
    expect(buildResolve({ text: USDC }, '', now)).not.toHaveProperty('postTimes')
  })
})

describe('routeBack', () => {
  it('stack not empty → pop, does not close', () => {
    const pop = vi.fn(), close = vi.fn()
    routeBack(true, pop, close)
    expect([pop.mock.calls.length, close.mock.calls.length]).toEqual([1, 0])
  })
  it('root → closes the sheet', () => {
    const pop = vi.fn(), close = vi.fn()
    routeBack(false, pop, close)
    expect([pop.mock.calls.length, close.mock.calls.length]).toEqual([0, 1])
  })
})

describe('resolvePayload', () => {
  it('resolve failure after a successful OCR: the retry does not call recognizeText again', async () => {
    const recognize = vi.fn().mockResolvedValue([{ text: `buy ${USDC}` }])
    const resolve = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue({ results: [] })
    const deps = { recognize, ensureInstall: vi.fn().mockResolvedValue(undefined), resolve }
    const cache = new Map<string, Promise<string>>()
    const p = { imageUri: 'file:///scry-share-1.png' }
    await expect(resolvePayload(p, deps, cache)).rejects.toThrow('network')
    await resolvePayload(p, deps, cache)
    expect(recognize).toHaveBeenCalledTimes(1)
    expect(resolve).toHaveBeenCalledTimes(2)
  })

  it('empty OCR → empty without network', async () => {
    const deps = { recognize: vi.fn().mockResolvedValue([]), ensureInstall: vi.fn(), resolve: vi.fn() }
    expect(await resolvePayload({ imageUri: 'u' }, deps, new Map())).toEqual({ kind: 'empty' })
    expect(deps.resolve).not.toHaveBeenCalled()
  })
})
