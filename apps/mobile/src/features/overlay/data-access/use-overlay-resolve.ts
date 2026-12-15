import { useQuery } from '@tanstack/react-query'
import { retryUnlessTimeout } from '@/lib/format'
import { useEffect, useState } from 'react'

import { api, secureTokenStore } from '@/lib/api/secure-store'
import { ensureInstall } from '@/lib/api/session'
import packageJson from '../../../../package.json'
import { ScryNative, type LaunchPayload } from '../../../../modules/scry-native'
import { resolvePayload, type ResolveDeps } from '../util/overlay-flow'

/** Initial payload + new launches while the sheet is alive (singleTask → onLaunch). */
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

const deps = {
  recognize: ScryNative.recognizeText,
  ensureInstall: () => ensureInstall(api, secureTokenStore, packageJson.version),
  resolve: (body: Parameters<ResolveDeps['resolve']>[0]) => api('resolve', { body }),
}

/** Manual input (Scan tab): the same resolve as the sheet, without an image. */
export const resolveText = (text: string) => resolvePayload({ text }, deps, ocrCache)

const resolve = (p: LaunchPayload) =>
  resolvePayload(
    p,
    deps,
    ocrCache,
  )

export function useOverlayResolve(payload: LaunchPayload | null | undefined) {
  return useQuery({
    queryKey: ['overlay-resolve', payload],
    queryFn: () => resolve(payload as LaunchPayload),
    enabled: !!payload,
    staleTime: Infinity,
    retry: retryUnlessTimeout(1),
  })
}
