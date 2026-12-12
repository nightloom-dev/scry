import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { useNet } from '@/features/cluster/data-access/use-net'
import type { Outcome } from '../util/sign-bundle'
import { activeLock, LOCK_TTL_MS, nextLock, signLockKey, type SignLock } from '../util/sign-lock'

/**
 * Замок подписи по (кластер, mint) в общем QueryClient (A-60): переживает размонтирование карточки.
 * Синхронизируется с итогом `sign.data`; use-sign-bundle о замке не знает. Возвращает живой замок (после TTL — undefined).
 */
export function useSignLock(mint: string, sign: { data?: Outcome & { signatures: string[] } }) {
  const net = useNet()
  const qc = useQueryClient()
  const key = signLockKey(net, mint)
  // gcTime Infinity: без наблюдателей запись не должна исчезнуть, иначе замок потеряется вместе с карточкой.
  const { data } = useQuery<SignLock | null>({ queryKey: key, queryFn: () => null, enabled: false, staleTime: Infinity, gcTime: Infinity })
  const [, tick] = useState(0)
  useEffect(() => {
    if (!sign.data) return
    const prev = qc.getQueryData<SignLock | null>(key) ?? undefined
    qc.setQueryData(key, nextLock(prev, sign.data, Date.now()) ?? null)
  }, [sign.data])
  const lock = activeLock(data ?? undefined, Date.now())
  useEffect(() => {
    if (!lock) return
    const id = setTimeout(() => tick((n) => n + 1), Math.max(0, lock.at + LOCK_TTL_MS - Date.now()) + 50)
    return () => clearTimeout(id)
  }, [lock])
  return lock ? { ...lock, cluster: net } : undefined
}
