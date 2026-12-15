import type { DrillSetupResponse } from '@scry/shared'
import { useIsMutating, useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { api } from '@/lib/api/secure-store'
import { ScryNative } from '../../../../modules/scry-native'
import { useWallet } from '@/features/wallet/data-access/use-wallet'
import { markDrillRang, markDrillStarted, saveDrillSetup, useDrillSession } from './drill-session'
import { shouldRing } from '../util/judge-tour'
import { alarmPayload, isDone, isPollTimeout, POLL_TIMEOUT_MS, POLL_TIMEOUT_MSG, pollInterval } from '../util/drill'

const SETUP_KEY = ['drillSetup']

/** Setup is saved on success so the Judge Tour (which sets it up in the background) and the Drill screen share one drill. */
export const useDrillSetup = () =>
  useMutation({
    mutationKey: SETUP_KEY,
    mutationFn: async (wallet: string) => {
      const res = await api('drillSetup', { body: { wallet } })
      saveDrillSetup(wallet, res)
      return res
    },
  })

/** A setup running anywhere in the app: a second screen must not start another one. */
export const useSetupRunning = () => useIsMutating({ mutationKey: SETUP_KEY }) > 0

const START_KEY = ['drillStart']

/** A Start running anywhere in the app: the Judge Tour's automatic Start and the Drill button never both fire. */
export const useStartRunning = () => useIsMutating({ mutationKey: START_KEY }) > 0

export const useDrillStart = (wallet: string | undefined) =>
  useMutation({
    mutationKey: START_KEY,
    mutationFn: (id: string) => api('drillStart', { params: { id }, body: {} }),
    onSuccess: () => wallet && markDrillStarted(wallet),
  })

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
  const wallet = useWallet().account?.address
  const rangAt = useDrillSession(wallet)?.rangAt
  useEffect(() => {
    if (!isDone(q.data) || !shouldRing({ done: true, rangInMemory: rang.has(setup.drillId), rangAt })) return
    rang.add(setup.drillId)
    if (wallet) markDrillRang(wallet)
    ScryNative.alarm.test(alarmPayload(setup, q.data)).catch(() => {})
  }, [q.data, setup, rangAt, wallet])
  return q
}
