import { Sensitivity } from '@scry/shared'
import { useSyncExternalStore } from 'react'

import { appStorage } from './storage'

type Sens = (typeof Sensitivity.options)[number]
const KEY = 'scry:default-sensitivity'
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** Invalid or empty value from storage -> normal. */
export const parseSensitivity = (raw: string | undefined): Sens => Sensitivity.catch('normal').parse(raw)

/** Default sensitivity (Settings): per device, sent in POST /v1/devices. */
export const getSensitivity = () => parseSensitivity(appStorage.getString(KEY))
export const setSensitivity = (s: Sens) => {
  appStorage.set(KEY, s)
  listeners.forEach((l) => l())
}
export const useSensitivity = () => useSyncExternalStore(subscribe, getSensitivity)
