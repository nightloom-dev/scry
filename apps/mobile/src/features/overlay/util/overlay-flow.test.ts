import type { ResolveResponse, RouteBody } from '@scry/shared'
import { describe, expect, it } from 'vitest'

import { buildResolve, buildResolveRequest, decide, parseManualPostTime, parsePostTime, payloadText, postTimeOf, targetsOf, type Target } from './overlay-flow'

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
    const hint = { key: 'resolve.unknown', params: {} }
    const r = res([{ index: 0, type: 'unknown', confidence: 'low', candidates: [], hint }])
    expect(decide(targetsOf(req, r), r)).toEqual({ kind: 'empty', hint })
  })
  it('wallet несёт mint при единственном токене и postTs', () => {
    const t = targetsOf(req, res([
      { index: 0, type: 'token', confidence: 'high', candidates: [cand(WSOL)] },
      { index: 1, type: 'wallet', confidence: 'high', candidates: [cand(USDC)] },
    ]), '2026-12-11T19:30:00.000Z')
    expect(t[1]).toEqual({ kind: 'wallet', address: USDC, token: WSOL, postTs: '2026-12-11T19:30:00.000Z' })
    const w = res([{ index: 1, type: 'wallet', confidence: 'high', candidates: [cand(USDC)] }])
    expect(targetsOf(req, w, 'a', ['a', 'b'])[0]).toMatchObject({ postTs: 'a', postTimes: ['a', 'b'] })
    const two = targetsOf(req, res([
      { index: 0, type: 'token', confidence: 'low', candidates: [cand(WSOL), cand(USDC)] },
      { index: 1, type: 'wallet', confidence: 'high', candidates: [cand(USDC)] },
    ]))
    expect(two.find((x) => x.kind === 'wallet')).toEqual({ kind: 'wallet', address: USDC })
  })
})

describe('parsePostTime', () => {
  const now = new Date(2026, 11, 11, 15, 0, 0)
  it('относительное и «вчера»', () => {
    expect(parsePostTime('2h', now)).toBe(new Date(2026, 11, 11, 13, 0, 0).toISOString())
    expect(parsePostTime('30 min', now)).toBe(new Date(2026, 11, 11, 14, 30, 0).toISOString())
    expect(parsePostTime('yesterday', now)).toBe(new Date(2026, 11, 10, 15, 0, 0).toISOString())
  })
  it('HH:MM: сегодня, а будущее время — вчера', () => {
    expect(parsePostTime('12:41', now)).toBe(new Date(2026, 11, 11, 12, 41, 0).toISOString())
    expect(parsePostTime('16:00', now)).toBe(new Date(2026, 11, 10, 16, 0, 0).toISOString())
  })
  it('мусор -> null; из текста берётся первое', () => {
    expect(parsePostTime('abc', now)).toBeNull()
    expect(postTimeOf('posted 2h ago, also 12:41', now)).toBe(new Date(2026, 11, 11, 13, 0, 0).toISOString())
    expect(postTimeOf('no time here', now)).toBeUndefined()
  })
  it('кандидаты: все времена без дублей, первый — postTs', () => {
    const b = buildResolve({ text: `${USDC} posted 2h ago, at 12:41, 2h` } as never, '', now)
    expect(b?.postTimes).toEqual([new Date(2026, 11, 11, 13, 0, 0).toISOString(), new Date(2026, 11, 11, 12, 41, 0).toISOString()])
    expect(b?.postTs).toBe(b?.postTimes?.[0])
  })
  it('ручной ввод: форматы, будущее и мусор -> null', () => {
    expect(parseManualPostTime(' 12:41 ', now)).toBe(new Date(2026, 11, 11, 12, 41, 0).toISOString())
    expect(parseManualPostTime('2026-12-11 09:05', now)).toBe(new Date(2026, 11, 11, 9, 5, 0).toISOString())
    expect(parseManualPostTime('2026-12-12 09:05', now)).toBeNull()
    expect(parseManualPostTime('2026-13-45 99:99', now)).toBeNull()
    expect(parseManualPostTime('soon', now)).toBeNull()
  })
})
