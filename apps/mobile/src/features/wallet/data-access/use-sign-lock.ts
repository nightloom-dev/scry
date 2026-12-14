import { skipToken, useQueries, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import { useNet } from '@/features/cluster/data-access/use-net'
import type { Outcome } from '../util/sign-bundle'
import { activeLock, beginLock, LOCK_TTL_MS, nextLock, releasesOnError, signLockKey, type SignLock } from '../util/sign-lock'

type Sign = { data?: Outcome & { signatures: string[] }; isError: boolean; error: unknown }

/**
 * Sign locks keyed by (cluster, id) in the shared QueryClient: they survive screen unmount.
 * `ids` is what we read (mint, `guard:<id>`, `exit:<incident>`); `begin(targets, tags)` sets a temporary lock on the targets before sending,
 * the `sign.data` result and the error apply only to the targets begin was called for. use-sign-bundle knows nothing about the lock.
 */
export function useSignLocks(ids: string[], sign: Sign) {
  const net = useNet()
  const qc = useQueryClient()
  const mine = useRef<string[]>([])
  // gcTime Infinity: with no observers the entry must not vanish, or the lock would be lost with the screen.
  const results = useQueries({ queries: ids.map((id) => ({ queryKey: signLockKey(net, id), queryFn: skipToken, staleTime: Infinity, gcTime: Infinity })) })
  const [, tick] = useState(0)
  const each = (f: (key: ReturnType<typeof signLockKey>) => void) => mine.current.forEach((id) => f(signLockKey(net, id)))
  useEffect(() => {
    if (!sign.data) return
    const outcome = sign.data
    each((key) => qc.setQueryData(key, nextLock(qc.getQueryData<SignLock | null>(key) ?? undefined, outcome, Date.now()) ?? null))
  }, [sign.data])
  // Release the temporary lock only if the transaction definitely was not sent (cancel, decline, -5).
  // Limitation: other errors hold the lock until the TTL (up to 90 s of false blocking, on the safe side); an error before sending (`sent:false`, keepSignatures) releases the lock.
  useEffect(() => {
    if (sign.isError && releasesOnError(sign.error)) each((key) => qc.setQueryData(key, null))
  }, [sign.isError])
  const now = Date.now()
  const locks: Record<string, SignLock | undefined> = {}
  ids.forEach((id, i) => { locks[id] = activeLock((results[i]?.data as SignLock | null | undefined) ?? undefined, now) })
  const soonest = Math.min(...Object.values(locks).map((l) => (l ? l.at + LOCK_TTL_MS : Infinity)))
  useEffect(() => {
    if (soonest === Infinity) return
    const id = setTimeout(() => tick((n) => n + 1), Math.max(0, soonest - Date.now()) + 50)
    return () => clearTimeout(id)
  }, [soonest])
  // Limitation: if the screen closes during signing, the lock lives until the TTL (up to 90 s of false blocking, on the safe side); nobody is left to read the result.
  const begin = (targets: string[] = ids, tags: Record<string, string> = {}) => {
    mine.current = targets
    targets.forEach((id) => qc.setQueryData(signLockKey(net, id), beginLock(Date.now(), tags[id])))
  }
  return { locks, net, begin }
}

/** A single mint (Trade, ArmGuard). */
export function useSignLock(mint: string, sign: Sign) {
  const { locks, net, begin } = useSignLocks([mint], sign)
  const lock = locks[mint]
  return { lock: lock ? { ...lock, cluster: net } : undefined, begin: () => begin() }
}
