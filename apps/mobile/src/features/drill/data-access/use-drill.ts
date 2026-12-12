import type { DrillSetupResponse } from '@scry/shared'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { api } from '@/lib/api/secure-store'
import { ScryNative } from '../../../../modules/scry-native'
import { alarmPayload, isDone, POLL_TIMEOUT_MS, pollInterval } from '../util/drill'

export const useDrillSetup = () => useMutation({ mutationFn: (wallet: string) => api('drillSetup', { body: { wallet } }) })

export const useDrillStart = () => useMutation({ mutationFn: (id: string) => api('drillStart', { params: { id }, body: {} }) })

/** Опрос статуса после Start; при executed — один локальный звонок (A-18). */
export function useDrillStatus(setup: DrillSetupResponse) {
  const t0 = useRef(Date.now())
  const q = useQuery({
    gcTime: 0, // не начинать с кэша прошлого прогона
    retry: false,
    queryKey: ['drill', setup.drillId],
    queryFn: () => {
      if (Date.now() - t0.current > POLL_TIMEOUT_MS) throw new Error('drill poll timeout')
      return api('drill', { params: { id: setup.drillId } })
    },
    refetchInterval: (query) => pollInterval(query.state.data, query.state.status === 'error'),
    refetchIntervalInBackground: true,
  })
  const rang = useRef(false)
  useEffect(() => {
    if (rang.current || !isDone(q.data)) return
    rang.current = true
    ScryNative.alarm.test(alarmPayload(setup, q.data)).catch(() => {})
  }, [q.data, setup])
  return q
}
