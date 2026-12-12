import type { ResolveResponse, RouteBody } from '@scry/shared'
import { describe, expect, it, vi } from 'vitest'

import hints from '@scry/shared/fixtures/resolve.hints.json'
import { buildResolve, buildResolveRequest, decide, payloadText, resolvePayload, routeBack, targetsOf, type Target } from './overlay-flow'

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const WSOL = 'So11111111111111111111111111111111111111112'
const screen = (...texts: string[]) => ({ texts: texts.map((text) => ({ text, bounds: [0, 0, 0, 0] as [number, number, number, number] })), capturedAt: 0 })
const cand = (address: string, symbol: string | null = null) => ({ address, symbol, name: null, logoUrl: null, reserveUsd: null })

describe('buildResolveRequest', () => {
  it('адрес из текста → entities без самого текста', () => {
    const req = buildResolveRequest({ text: `buy this ${USDC} now` })
    expect(req).toEqual({ entities: [{ kind: 'address', value: USDC }] })
    expect(JSON.stringify(req)).not.toContain('buy this')
  })
  it('тикеры рядом с обрезанным адресом → contextTickers', () => {
    const req = buildResolveRequest({ text: '$BONK EPjF...Dt1v' })
    expect(req?.entities.map((e: { kind: string }) => e.kind)).toEqual(['ticker', 'truncated'])
    expect(req?.contextTickers).toEqual(['BONK'])
  })
  it('contextTickers нет без обрезанного адреса', () => {
    expect(buildResolveRequest({ text: '$BONK' })?.contextTickers).toBeUndefined()
  })
  it('entity из ассистента — единственная сущность, экран не разбирается', () => {
    const entity = { kind: 'ticker', symbol: 'WIF' } as const
    const req = buildResolveRequest({ entity, screen: screen(USDC) })
    expect(req?.entities).toEqual([entity])
  })
  it('обрезанный entity + $TICKER на экране → contextTickers', () => {
    const entity = { kind: 'truncated', prefix: 'EPjF', suffix: 'Dt1v' } as const
    const req = buildResolveRequest({ entity, screen: screen('look $BONK') })
    expect(req).toEqual({ entities: [entity], contextTickers: ['BONK'] })
  })
  it('нет сущностей → null', () => {
    expect(buildResolveRequest({ text: 'hello world' })).toBeNull()
    expect(buildResolveRequest({})).toBeNull()
  })
  it('дополнительный текст (OCR) добавляется', () => {
    expect(buildResolveRequest({}, USDC)?.entities).toHaveLength(1)
  })
  it('payloadText: text приоритетнее screen', () => {
    expect(payloadText({ text: 'a', screen: screen('b') })).toBe('a')
    expect(payloadText({ screen: screen('b', 'c') })).toBe('b\nc')
  })
})

describe('targetsOf + decide', () => {
  const req: RouteBody<'resolve'> = { entities: [{ kind: 'ticker', symbol: 'WIF' }, { kind: 'address', value: USDC }] }
  const res = (results: ResolveResponse['results']): ResolveResponse => ({ results })

  it('один токен → open', () => {
    const t = targetsOf(req, res([{ index: 1, type: 'token', confidence: 'high', candidates: [cand(USDC, 'USDC')] }]))
    expect(decide(t)).toEqual({ kind: 'open', target: { kind: 'token', mint: USDC, symbol: 'USDC', name: null } })
  })
  it('несколько кандидатов → choose', () => {
    const t = targetsOf(req, res([{ index: 0, type: 'token', confidence: 'low', candidates: [cand(USDC), cand(WSOL)] }]))
    expect(decide(t).kind).toBe('choose')
  })
  it('дубли схлопываются', () => {
    const r: ResolveResponse['results'][number] = { index: 0, type: 'token', confidence: 'high', candidates: [cand(USDC)] }
    expect(targetsOf(req, res([r, { ...r, index: 1 }]))).toHaveLength(1)
  })
  it('ticker берёт символ из входной сущности; wallet — первый кандидат', () => {
    const t = targetsOf(req, res([
      { index: 0, type: 'ticker', confidence: 'medium', candidates: [] },
      { index: 1, type: 'wallet', confidence: 'high', candidates: [cand(USDC)] },
    ]))
    expect(t).toEqual<Target[]>([{ kind: 'ticker', symbol: 'WIF' }, { kind: 'wallet', address: USDC }])
  })
  it('unknown/pool/tx → empty', () => {
    const t = targetsOf(req, res([{ index: 0, type: 'unknown', confidence: 'low', candidates: [cand(USDC)] }]))
    expect(decide(t)).toEqual({ kind: 'empty' })
  })
  it('pool → base token → open; tx с несколькими минтами → choose', () => {
    const pool = targetsOf(req, res([{ index: 1, type: 'pool', confidence: 'high', candidates: [cand(USDC, 'USDC')] }]))
    expect(decide(pool).kind).toBe('open')
    const tx = targetsOf(req, res([{ index: 1, type: 'tx', confidence: 'high', candidates: [cand(USDC), cand(WSOL)] }]))
    expect(decide(tx).kind).toBe('choose')
  })
  it('wallet без кандидатов → адрес из входной сущности', () => {
    const t = targetsOf(req, res([{ index: 1, type: 'wallet', confidence: 'high', candidates: [] }]))
    expect(t).toEqual<Target[]>([{ kind: 'wallet', address: USDC }])
  })
  it('unknown с hint → empty с hint', () => {
    const hint = { key: 'resolve.not_found', params: {} }
    const r = res([{ index: 0, type: 'unknown', confidence: 'low', candidates: [], hint }])
    expect(decide(targetsOf(req, r), r)).toEqual({ kind: 'empty', hint })
  })
  describe('hint сервера (resolve.hints.json)', () => {
    const fx = hints as unknown as ResolveResponse
    const only = (type: string, key: string) => {
      const r = fx.results.find((x) => x.type === type && x.hint?.key === key)!
      const rq: RouteBody<'resolve'> = { entities: [{ kind: 'ticker', symbol: 'ZZZ' }] }
      return { r, rq, one: { results: [{ ...r, index: 0 }] } as ResolveResponse }
    }
    it.each(['resolve.ticker_not_found', 'resolve.market_data_unavailable'])('ticker %s без кандидатов → empty с hint', (key) => {
      const { r, rq, one } = only('ticker', key)
      expect(decide(targetsOf(rq, one), one)).toEqual({ kind: 'empty', hint: r.hint })
    })
    it('tx без кандидатов (подпись не найдена) → empty с hint', () => {
      const { r, rq, one } = only('tx', 'resolve.transaction')
      const bare = { results: [{ ...one.results[0]!, candidates: [] }] }
      expect(decide(targetsOf(rq, bare), bare)).toEqual({ kind: 'empty', hint: r.hint })
    })
    it('tx с живыми минтами по-прежнему открывает цели, hint не перекрывает', () => {
      const { rq, one } = only('tx', 'resolve.transaction')
      const targets = targetsOf(rq, one)
      expect(targets).toHaveLength(2)
      expect(decide(targets, one)).toEqual({ kind: 'choose', targets, hint: one.results[0]!.hint })
    })
    it('токен + tx без кандидатов → open токена, без заголовка tx', () => {
      const { one } = only('tx', 'resolve.transaction')
      const rq: RouteBody<'resolve'> = { entities: [{ kind: 'address', value: USDC }, { kind: 'link', url: 'x' } as never] }
      const r = res([
        { index: 0, type: 'token', confidence: 'high', candidates: [cand(USDC, 'USDC')] },
        { ...one.results[0]!, index: 1, candidates: [] },
      ])
      expect(decide(targetsOf(rq, r), r)).toEqual({ kind: 'open', target: { kind: 'token', mint: USDC, symbol: 'USDC', name: null } })
    })
    it('tx с одним минтом → choose с одной целью и hint', () => {
      const { rq, one } = only('tx', 'resolve.transaction')
      const single = { results: [{ ...one.results[0]!, candidates: one.results[0]!.candidates.slice(0, 1) }] }
      const targets = targetsOf(rq, single)
      expect(decide(targets, single)).toEqual({ kind: 'choose', targets, hint: single.results[0]!.hint })
      expect(targets).toHaveLength(1)
    })
    it('ticker без hint и без кандидатов (мок или отфильтрованный кандидат) → карточка тикера', () => {
      const rq: RouteBody<'resolve'> = { entities: [{ kind: 'ticker', symbol: 'WIF' }] }
      const r = res([{ index: 0, type: 'ticker', confidence: 'low', candidates: [] }])
      expect(decide(targetsOf(rq, r), r)).toEqual({ kind: 'open', target: { kind: 'ticker', symbol: 'WIF' } })
    })
  })
  it('wallet несёт mint при единственном токене и кандидатов времени', () => {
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

describe('buildResolve: кандидаты времени', () => {
  it('все времена без дублей; postTs не выбирается автоматически', () => {
    const now = new Date(2026, 11, 11, 15, 0, 0)
    const b = buildResolve({ text: `${USDC} posted 2h ago, at 12:41, 2h` }, '', now)
    expect(b?.postTimes).toEqual([new Date(2026, 11, 11, 13, 0, 0).toISOString(), new Date(2026, 11, 11, 12, 41, 0).toISOString()])
    expect(b).not.toHaveProperty('postTs')
    expect(buildResolve({ text: USDC }, '', now)).not.toHaveProperty('postTimes')
  })
})

describe('routeBack', () => {
  it('стек не пуст → pop, не закрывает', () => {
    const pop = vi.fn(), close = vi.fn()
    routeBack(true, pop, close)
    expect([pop.mock.calls.length, close.mock.calls.length]).toEqual([1, 0])
  })
  it('корень → закрывает шторку', () => {
    const pop = vi.fn(), close = vi.fn()
    routeBack(false, pop, close)
    expect([pop.mock.calls.length, close.mock.calls.length]).toEqual([0, 1])
  })
})

describe('resolvePayload', () => {
  it('сбой resolve после успешного OCR: повтор не зовёт recognizeText второй раз', async () => {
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

  it('пустой OCR → empty без сети', async () => {
    const deps = { recognize: vi.fn().mockResolvedValue([]), ensureInstall: vi.fn(), resolve: vi.fn() }
    expect(await resolvePayload({ imageUri: 'u' }, deps, new Map())).toEqual({ kind: 'empty' })
    expect(deps.resolve).not.toHaveBeenCalled()
  })
})
