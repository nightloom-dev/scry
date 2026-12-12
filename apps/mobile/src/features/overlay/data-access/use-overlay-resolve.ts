import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { api, secureTokenStore } from '@/lib/api/secure-store'
import { ensureInstall } from '@/lib/api/session'
import packageJson from '../../../../package.json'
import { ScryNative, type LaunchPayload } from '../../../../modules/scry-native'
import { resolvePayload } from '../util/overlay-flow'

/** Первичный payload + новые запуски при живой шторке (singleTask → onLaunch). */
export function useLaunchPayload() {
  const [payload, setPayload] = useState<LaunchPayload | null | undefined>(undefined)
  useEffect(() => {
    const sub = ScryNative.addLaunchListener(setPayload)
    ScryNative.getLaunchPayload().then((p) => setPayload((cur) => cur ?? p), () => setPayload(null))
    return () => sub.remove()
  }, [])
  return payload
}

const ocrCache = new Map<string, Promise<string>>()

const resolve = (p: LaunchPayload) =>
  resolvePayload(
    p,
    {
      recognize: ScryNative.recognizeText,
      ensureInstall: () => ensureInstall(api, secureTokenStore, packageJson.version),
      resolve: (body) => api('resolve', { body }),
    },
    ocrCache,
  )

export function useOverlayResolve(payload: LaunchPayload | null | undefined) {
  return useQuery({
    queryKey: ['overlay-resolve', payload],
    queryFn: () => resolve(payload as LaunchPayload),
    enabled: !!payload,
    staleTime: Infinity,
    retry: 1,
  })
}
