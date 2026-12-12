import { routes } from '@scry/shared'
import { describe, expect, it, vi } from 'vitest'

import { ApiClientError } from '../../../lib/api/client'
import { retryConfirm, settleSign } from '../../wallet/util/sign-bundle'
import { pickFixture } from '../../../lib/api/fixtures'
import { type KV, NEEDS_WALLET, prepareAnchor, readReceipts, saveReceipt, signatureToStore, storeMemoSignature, WRONG_CLUSTER, withMemoSignature } from './receipts'

describe('signatureToStore', () => {
  const base = { signatures: ['S'], confirms: ['confirmed' as const], unknown: false }
  it('confirmed — сохраняется', () => expect(signatureToStore(base)).toBe('S'))
  it.each([
    ['unknown confirm', { ...base, confirms: ['unknown' as const] }],
    ['failed', { ...base, confirms: ['failed' as const] }],
    ['-4 (статус неизвестен)', { signatures: [], confirms: [], unknown: true }],
    ['отказ (нет данных)', undefined],
  ])('%s — не сохраняется', (_n, res) => expect(signatureToStore(res)).toBeUndefined())
})

describe('storeMemoSignature', () => {
  it('confirmed — сохраняет подпись; unconfirmed — ничего, потом повтор сохраняет ровно раз', async () => {
    const store = kv()
    const r = await saveReceipt({ account: 'W', request: async () => fx, kv: store }, 'v_1')
    const set = vi.spyOn(store, 'set')
    const base = { signatures: ['S'], unknown: false }
    expect(storeMemoSignature(store, r.hash, { ...base, confirms: ['unconfirmed'] })).toBe(false)
    expect(set).toHaveBeenCalledTimes(0)
    expect(storeMemoSignature(store, r.hash, { ...base, confirms: ['confirmed'] })).toBe(true)
    expect(set).toHaveBeenCalledTimes(1)
    expect(readReceipts(store)[0].memoSignature).toBe('S')
  })
})

describe('prepareAnchor', () => {
  it('берёт свежий memo по verdictId, подпись при том же хэше остаётся', async () => {
    const store = kv()
    const r = await saveReceipt({ account: 'W', request: async () => fx, kv: store }, 'v_1')
    withMemoSignature(store, r.hash, 'SIG')
    const request = vi.fn(async () => ({ ...fx, memo: { ...fx.memo, transactions: [{ ...fx.memo.transactions[0], tx: 'FRESH' }] } }))
    const fresh = await prepareAnchor({ account: 'W', net: 'devnet', request, kv: store }, r)
    expect(request).toHaveBeenCalledWith('v_1')
    expect(fresh.memo.transactions[0].tx).toBe('FRESH')
    expect(readReceipts(store)[0].memoSignature).toBe('SIG')
  })
  it('кластер memo не совпал с сетью — отказ', async () => {
    const store = kv()
    const r = await saveReceipt({ account: 'W', request: async () => fx, kv: store }, 'v_1')
    await expect(prepareAnchor({ account: 'W', net: 'mainnet', request: async () => fx, kv: store }, r)).rejects.toThrow(WRONG_CLUSTER)
  })
})

const kv = (): KV => {
  const m = new Map<string, string>()
  return { getString: (k) => m.get(k), set: (k, v) => void m.set(k, v) }
}
const fx = routes.receipt.response.parse(pickFixture('receipt'))

describe('saveReceipt', () => {
  it('кладёт хэш в список, повторное сохранение не дублирует', async () => {
    const store = kv()
    const request = vi.fn(async () => fx)
    await saveReceipt({ account: 'W', request, kv: store }, 'v_1')
    await saveReceipt({ account: 'W', request, kv: store }, 'v_1')
    expect(readReceipts(store).map((r) => r.hash)).toEqual([fx.hash])
  })
  it('без кошелька — отказ без сети и без записи', async () => {
    const store = kv()
    const request = vi.fn(async () => fx)
    await expect(saveReceipt({ request, kv: store }, 'v_1')).rejects.toThrow(NEEDS_WALLET)
    expect(request).not.toHaveBeenCalled()
    expect(readReceipts(store)).toEqual([])
  })
  it('подпись memo переживает повторное сохранение', async () => {
    const store = kv()
    await saveReceipt({ account: 'W', request: async () => fx, kv: store }, 'v_1')
    withMemoSignature(store, fx.hash, 'SIG')
    await saveReceipt({ account: 'W', request: async () => fx, kv: store }, 'v_1')
    expect(readReceipts(store)[0].memoSignature).toBe('SIG')
  })
})

describe('memoSignature после unconfirmed', () => {
  const reject = async () => { throw new ApiClientError('unauthorized', 'm', 401) }
  const setup = async () => {
    const store = kv()
    const r = await saveReceipt({ account: 'W', request: async () => fx, kv: store }, 'v_1')
    const first = await settleSign('mwa', fx.memo, ['MEMO_SIG'], undefined, reject)
    return { store, r, first }
  }
  it('сам unconfirmed ничего не сохраняет', async () => {
    const { store, first } = await setup()
    expect(first.confirms).toEqual(['unconfirmed'])
    expect(signatureToStore(first)).toBeUndefined()
    expect(readReceipts(store)[0].memoSignature).toBeUndefined()
  })
  it('повтор txConfirm -> confirmed -> memoSignature в списке', async () => {
    const { store, r, first } = await setup()
    const res = await retryConfirm(fx.memo, first, async () => ({ status: 'confirmed' as const }))
    const sig = signatureToStore(res)
    expect(sig).toBe('MEMO_SIG')
    withMemoSignature(store, r.hash, sig!)
    expect(readReceipts(store)[0].memoSignature).toBe('MEMO_SIG')
  })
})
