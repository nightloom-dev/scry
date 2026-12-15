// Local list of saved receipts: storage is MMKV behind a narrow interface, a Map in tests.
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

/** New receipt goes on top; the same hash replaces the old entry (no duplicates), keeping the memo signature. */
export function upsertReceipt(kv: KV, r: StoredReceipt): StoredReceipt[] {
  const list = readReceipts(kv)
  const prev = list.find((x) => x.hash === r.hash)
  const next = [{ ...r, memoSignature: r.memoSignature ?? prev?.memoSignature }, ...list.filter((x) => x.hash !== r.hash)]
  kv.set(KEY, JSON.stringify(next))
  return next
}

/** POST /v1/receipts + add to the list. Without a wallet, refuse before the network (the JWT is issued only after SIWS). */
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

/** Fresh memo before signing (the blockhash goes stale): the same POST by verdictId; the memo cluster must match the app network. */
export async function prepareAnchor(
  d: { account?: string; net: string; request: (verdictId: string) => Promise<ReceiptResponse>; kv: KV },
  r: StoredReceipt,
): Promise<StoredReceipt> {
  const fresh = await saveReceipt(d, r.verdictId)
  if (fresh.memo.cluster !== d.net) throw new Error(WRONG_CLUSTER)
  return fresh
}

/** The memo signature is stored only after a confirmed transaction; unknown/failed/-4/refusal store nothing. */
export function signatureToStore(res: { signatures: string[]; confirms: Confirm[]; unknown: boolean } | undefined): string | undefined {
  return res && !res.unknown && res.confirms[0] === 'confirmed' ? res.signatures[0] : undefined
}

export const withMemoSignature = (kv: KV, hash: string, memoSignature: string) => {
  const r = readReceipts(kv).find((x) => x.hash === hash)
  if (r) upsertReceipt(kv, { ...r, memoSignature })
}

/** Memo signature into the list: only for confirmed. */
export function storeMemoSignature(kv: KV, hash: string, res: Parameters<typeof signatureToStore>[0]): void {
  const sig = signatureToStore(res)
  if (sig) withMemoSignature(kv, hash, sig)
}
