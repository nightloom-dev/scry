// Локальный список сохранённых квитанций (§9.3): хранилище — MMKV за узким интерфейсом, в тестах — Map.
import type { RouteResponse } from '@scry/shared'
import type { Confirm } from '../../wallet/util/sign-bundle'

type ReceiptResponse = RouteResponse<'receipt'>

export type StoredReceipt = ReceiptResponse & { verdictId: string; memoSignature?: string }
export type KV = { getString(key: string): string | undefined; set(key: string, value: string): void }

const KEY = 'scry:receipts'

export const NEEDS_WALLET = 'receipt.needs_wallet'

export function readReceipts(kv: KV): StoredReceipt[] {
  try {
    const v = JSON.parse(kv.getString(KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

/** Новая квитанция сверху; тот же хэш заменяет старую запись (без дублей), сохраняя подпись memo. */
export function upsertReceipt(kv: KV, r: StoredReceipt): StoredReceipt[] {
  const list = readReceipts(kv)
  const prev = list.find((x) => x.hash === r.hash)
  const next = [{ ...r, memoSignature: r.memoSignature ?? prev?.memoSignature }, ...list.filter((x) => x.hash !== r.hash)]
  kv.set(KEY, JSON.stringify(next))
  return next
}

/** POST /v1/receipts + запись в список. Без кошелька — отказ до сети (JWT выдаётся только после SIWS). */
export async function saveReceipt(
  d: { account?: string; request: (verdictId: string) => Promise<ReceiptResponse>; kv: KV },
  verdictId: string,
): Promise<StoredReceipt> {
  if (!d.account) throw new Error(NEEDS_WALLET)
  const r = { ...(await d.request(verdictId)), verdictId }
  upsertReceipt(d.kv, r)
  return r
}

export const WRONG_CLUSTER = 'receipt.wrong_cluster'

/** Свежий memo перед подписью (blockhash устаревает): тот же POST по verdictId; кластер memo должен совпасть с сетью приложения. */
export async function prepareAnchor(
  d: { account?: string; net: string; request: (verdictId: string) => Promise<ReceiptResponse>; kv: KV },
  r: StoredReceipt,
): Promise<StoredReceipt> {
  const fresh = await saveReceipt(d, r.verdictId)
  if (fresh.memo.cluster !== d.net) throw new Error(WRONG_CLUSTER)
  return fresh
}

/** Подпись memo сохраняем только после подтверждённой транзакции; unknown/failed/-4/отказ — нет. */
export function signatureToStore(res: { signatures: string[]; confirms: Confirm[]; unknown: boolean } | undefined): string | undefined {
  return res && !res.unknown && res.confirms[0] === 'confirmed' ? res.signatures[0] : undefined
}

export const withMemoSignature = (kv: KV, hash: string, memoSignature: string) => {
  const r = readReceipts(kv).find((x) => x.hash === hash)
  if (r) upsertReceipt(kv, { ...r, memoSignature })
}

/** Подпись memo в список — только для confirmed; true, если сохранили. */
export function storeMemoSignature(kv: KV, hash: string, res: Parameters<typeof signatureToStore>[0]): boolean {
  const sig = signatureToStore(res)
  if (sig) withMemoSignature(kv, hash, sig)
  return !!sig
}
