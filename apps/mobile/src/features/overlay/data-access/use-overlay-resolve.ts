import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { api, secureTokenStore } from '@/lib/api/secure-store'
import { ensureInstall } from '@/lib/api/session'
import packageJson from '../../../../package.json'
import { ScryNative, type LaunchPayload } from '../../../../modules/scry-native'
import { buildResolveRequest, decide, payloadText, postTimeOf, targetsOf, type Decision } from '../util/overlay-flow'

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

async function resolve(p: LaunchPayload): Promise<Decision> {
  // Картинка: OCR на устройстве, дальше тот же разбор текста (§4.4).
  const ocr = p.imageUri ? (await ScryNative.recognizeText(p.imageUri)).map((b) => b.text).join('\n') : ''
  const req = buildResolveRequest(p, ocr)
  if (!req) return { kind: 'empty' }
  // Холодный старт через шторку: install-токен должен быть до resolve; ошибку не глотаем → error-состояние.
  await ensureInstall(api, secureTokenStore, packageJson.version)
  const res = await api('resolve', { body: req })
  return decide(targetsOf(req, res, postTimeOf([payloadText(p), ocr].filter(Boolean).join('\n'))), res)
}

export function useOverlayResolve(payload: LaunchPayload | null | undefined) {
  return useQuery({
    queryKey: ['overlay-resolve', payload],
    queryFn: () => resolve(payload as LaunchPayload),
    enabled: !!payload,
    staleTime: Infinity,
    retry: 1,
  })
}
