import { skipToken, useQueries, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import { useNet } from '@/features/cluster/data-access/use-net'
import type { Outcome } from '../util/sign-bundle'
import { activeLock, beginLock, LOCK_TTL_MS, nextLock, releasesOnError, signLockKey, type SignLock } from '../util/sign-lock'

type Sign = { data?: Outcome & { signatures: string[] }; isError: boolean; error: unknown }

/**
 * Замки подписи по (кластер, id) в общем QueryClient (A-60): переживают размонтирование экрана.
 * `ids` — что читаем (mint, `guard:<id>`, `exit:<incident>`); `begin(targets, tags)` ставит временный замок на цели перед отправкой,
 * итог `sign.data` и ошибка применяются только к тем целям, на которые вызван begin. use-sign-bundle о замке не знает.
 */
export function useSignLocks(ids: string[], sign: Sign) {
  const net = useNet()
  const qc = useQueryClient()
  const mine = useRef<string[]>([])
  // gcTime Infinity: без наблюдателей запись не должна исчезнуть, иначе замок потеряется вместе с экраном.
  const results = useQueries({ queries: ids.map((id) => ({ queryKey: signLockKey(net, id), queryFn: skipToken, staleTime: Infinity, gcTime: Infinity })) })
  const [, tick] = useState(0)
  const each = (f: (key: ReturnType<typeof signLockKey>) => void) => mine.current.forEach((id) => f(signLockKey(net, id)))
  useEffect(() => {
    if (!sign.data) return
    const outcome = sign.data
    each((key) => qc.setQueryData(key, nextLock(qc.getQueryData<SignLock | null>(key) ?? undefined, outcome, Date.now()) ?? null))
  }, [sign.data])
  // Временный замок снимаем, только если транзакция точно не ушла (отмена, отказ, -5).
  // ponytail: прочие ошибки, включая сбой до отправки, держат замок до TTL — ложная блокировка ≤90 с в безопасную сторону; точный разбор кодов MWA — scry-9t0.33.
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
  // ponytail: если экран закрыли во время подписи, замок живёт до TTL (≤90 с ложной блокировки в безопасную сторону); итог некому прочесть.
  const begin = (targets: string[] = ids, tags: Record<string, string> = {}) => {
    mine.current = targets
    targets.forEach((id) => qc.setQueryData(signLockKey(net, id), beginLock(Date.now(), tags[id])))
  }
  return { locks, net, begin }
}

/** Один mint (Trade, ArmGuard). */
export function useSignLock(mint: string, sign: Sign) {
  const { locks, net, begin } = useSignLocks([mint], sign)
  const lock = locks[mint]
  return { lock: lock ? { ...lock, cluster: net } : undefined, begin: () => begin() }
}
