import type { ResolveResponse, RouteBody } from '@scry/shared'
import { describe, expect, it } from 'vitest'

import { buildResolveRequest, decide, payloadText, targetsOf, type Target } from './overlay-flow'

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
})
