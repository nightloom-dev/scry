import type { ResolveResponse, RouteBody } from '@scry/shared'
import { describe, expect, it } from 'vitest'

import { buildResolveRequest, decide, payloadText, targetsOf, type Target } from './overlay-flow'

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const WSOL = 'So11111111111111111111111111111111111111112'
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
  it('entity из ассистента идёт первой; тексты экрана тоже разбираются', () => {
    const entity = { kind: 'ticker', symbol: 'WIF' } as const
    const req = buildResolveRequest({ entity, screen: { texts: [{ text: USDC }] } })
    expect(req?.entities).toEqual([entity, { kind: 'address', value: USDC }])
  })
  it('нет сущностей → null', () => {
    expect(buildResolveRequest({ text: 'hello world' })).toBeNull()
    expect(buildResolveRequest({})).toBeNull()
  })
  it('дополнительный текст (OCR) добавляется', () => {
    expect(buildResolveRequest({}, USDC)?.entities).toHaveLength(1)
  })
  it('payloadText: text приоритетнее screen', () => {
    expect(payloadText({ text: 'a', screen: { texts: [{ text: 'b' }] } })).toBe('a')
    expect(payloadText({ screen: { texts: [{ text: 'b' }, { text: 'c' }] } })).toBe('b\nc')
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
})
