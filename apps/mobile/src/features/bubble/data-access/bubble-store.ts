import { useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { createMMKV } from 'react-native-mmkv'

import { APP_STORAGE_ID } from '@/features/cluster/data-access/create-cluster-props'
import { ScryNative, type Pin } from '../../../../modules/scry-native'
import { MAX_PINS, applyBubbleEvent, bubbleCommand } from '../util/pins'

const PINS_KEY = 'scry:bubble-pins'
const ON_KEY = 'scry:bubble-enabled'
const storage = createMMKV({ id: APP_STORAGE_ID })
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

// Снимок кэшируем по сырой строке: useSyncExternalStore требует стабильной ссылки.
let cachedRaw: string | undefined
let cachedPins: Pin[] = []
export function getPins(): Pin[] {
  const raw = storage.getString(PINS_KEY)
  if (raw !== cachedRaw) {
    cachedRaw = raw
    try {
      const v: unknown = raw ? JSON.parse(raw) : []
      cachedPins = Array.isArray(v) ? (v as Pin[]).slice(0, MAX_PINS) : []
    } catch {
      cachedPins = []
    }
  }
  return cachedPins
}
export const setPins = (pins: Pin[]) => {
  storage.set(PINS_KEY, JSON.stringify(pins))
  emit()
}
const write = (s: { pins: Pin[]; enabled: boolean }) => {
  storage.set(PINS_KEY, JSON.stringify(s.pins))
  storage.set(ON_KEY, s.enabled)
  emit()
}
export const isBubbleEnabled = () => storage.getBoolean(ON_KEY) === true
export const setBubbleEnabled = (on: boolean) => {
  storage.set(ON_KEY, on)
  emit()
}

export const usePins = () => useSyncExternalStore(subscribe, getPins)
export const useBubbleEnabled = () => useSyncExternalStore(subscribe, isBubbleEnabled)

let started = false
/** Один раз на рантайм (MainActivity и OverlayActivity делят JS): список/переключатель → пузырь, события пузыря → хранилище. */
export function startBubbleSync() {
  if (started) return
  started = true
  const apply = () => {
    const pins = getPins()
    // show идемпотентен; без права/сервиса промис отклоняется — повтор при возврате в приложение.
    const p = bubbleCommand(isBubbleEnabled(), pins) === 'show' ? ScryNative.bubble.show(pins) : ScryNative.bubble.hide()
    p.catch(() => {})
  }
  ScryNative.bubble.addListener((e) => write(applyBubbleEvent({ pins: getPins(), enabled: isBubbleEnabled() }, e)))
  AppState.addEventListener('change', (s) => s === 'active' && apply())
  subscribe(apply)
  apply()
}
