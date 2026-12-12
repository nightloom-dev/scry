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

/** Невалидное или пустое значение из хранилища -> normal. */
export const parseSensitivity = (raw: string | undefined): Sens => Sensitivity.catch('normal').parse(raw)

/** Чувствительность по умолчанию (Настройки): общая для устройства, уходит в POST /v1/devices. */
export const getSensitivity = () => parseSensitivity(appStorage.getString(KEY))
export const setSensitivity = (s: Sens) => {
  appStorage.set(KEY, s)
  listeners.forEach((l) => l())
}
export const useSensitivity = () => useSyncExternalStore(subscribe, getSensitivity)
