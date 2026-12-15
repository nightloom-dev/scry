import type { DrillSetupResponse } from '@scry/shared'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { api } from '@/lib/api/secure-store'
import { ScryNative } from '../../../../modules/scry-native'
import { alarmPayload, isDone, isPollTimeout, POLL_TIMEOUT_MS, POLL_TIMEOUT_MSG, pollInterval } from '../util/drill'

export const useDrillSetup = () => useMutation({ mutationFn: (wallet: string) => api('drillSetup', { body: { wallet } }) })

export const useDrillStart = () => useMutation({ mutationFn: (id: string) => api('drillStart', { params: { id }, body: {} }) })

/** Polls the status after Start; on executed, rings one local call. */
// One call per drillId, even if the screen remounts.
const rang = new Set<string>()

export function useDrillStatus(setup: DrillSetupResponse) {
  const t0 = useRef(Date.now())
  const q = useQuery({
    gcTime: 0, // do not start from the previous run's cache
    retry: (n, e) => !isPollTimeout(e) && n < 3,
    queryKey: ['drill', setup.drillId],
    queryFn: () => {
      if (Date.now() - t0.current > POLL_TIMEOUT_MS) throw new Error(POLL_TIMEOUT_MSG)
      return api('drill', { params: { id: setup.drillId } })
    },
    refetchInterval: (query) => pollInterval(query.state.data, isPollTimeout(query.state.error)),
    refetchIntervalInBackground: true,
  })
  useEffect(() => {
    if (rang.has(setup.drillId) || !isDone(q.data)) return
    rang.add(setup.drillId)
    ScryNative.alarm.test(alarmPayload(setup, q.data)).catch(() => {})
  }, [q.data, setup])
  return q
}
