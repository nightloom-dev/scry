import type { DrillSetupResponse } from '@scry/shared'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { useNet } from '@/features/cluster/data-access/use-net'
import { api } from '@/lib/api/secure-store'
import { ScryNative } from '../../../../modules/scry-native'
import { alarmPayload, isDone, pollInterval } from '../util/drill'

export const useDrillSetup = () => useMutation({ mutationFn: (wallet: string) => api('drillSetup', { body: { wallet } }) })

export const useDrillStart = () => useMutation({ mutationFn: (id: string) => api('drillStart', { params: { id }, body: {} }) })

/** Опрос статуса после Start; при executed — один локальный звонок (A-18). */
export function useDrillStatus(setup: DrillSetupResponse, started: boolean) {
  const net = useNet()
  const q = useQuery({
    enabled: started,
    queryKey: ['drill', setup.drillId],
    queryFn: () => api('drill', { params: { id: setup.drillId } }),
    refetchInterval: (query) => pollInterval(query.state.data),
  })
  const rang = useRef(false)
  useEffect(() => {
    if (rang.current || !isDone(q.data)) return
    rang.current = true
    ScryNative.alarm.test(alarmPayload(setup, q.data, net)).catch(() => {})
  }, [q.data, setup, net])
  return q
}
