import { routes } from '@scry/shared'
import { describe, expect, it, vi } from 'vitest'

import { pickFixture } from '../../../lib/api/fixtures'
import { type KV, NEEDS_WALLET, prepareAnchor, readReceipts, saveReceipt, signatureToStore, WRONG_CLUSTER, withMemoSignature } from './receipts'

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
