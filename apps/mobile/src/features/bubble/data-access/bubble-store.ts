import { appStorage } from '@/lib/storage'
import { useSyncExternalStore } from 'react'
import { AppState } from 'react-native'

import { ScryNative, type Pin } from '../../../../modules/scry-native'
import { MAX_PINS, applyBubbleEvent, bubbleCommand } from '../util/pins'

const PINS_KEY = 'scry:bubble-pins'
const ON_KEY = 'scry:bubble-enabled'
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

// Cache the snapshot by raw string: useSyncExternalStore requires a stable reference.
let cachedRaw: string | undefined
let cachedPins: Pin[] = []
export function getPins(): Pin[] {
  const raw = appStorage.getString(PINS_KEY)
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
  appStorage.set(PINS_KEY, JSON.stringify(pins))
  emit()
}
const write = (s: { pins: Pin[]; enabled: boolean }) => {
  appStorage.set(PINS_KEY, JSON.stringify(s.pins))
  appStorage.set(ON_KEY, s.enabled)
  emit()
}
export const isBubbleEnabled = () => appStorage.getBoolean(ON_KEY) === true
export const setBubbleEnabled = (on: boolean) => {
  appStorage.set(ON_KEY, on)
  emit()
}

export const usePins = () => useSyncExternalStore(subscribe, getPins)
export const useBubbleEnabled = () => useSyncExternalStore(subscribe, isBubbleEnabled)

let started = false
/** Once per runtime (MainActivity and OverlayActivity share the JS): list/toggle -> bubble, bubble events -> store. */
export function startBubbleSync() {
  if (started) return
  started = true
  const apply = () => {
    const pins = getPins()
    // show is idempotent; without the permission/service the promise rejects; it is retried when the app returns to the foreground.
    const p = bubbleCommand(isBubbleEnabled(), pins) === 'show' ? ScryNative.bubble.show(pins) : ScryNative.bubble.hide()
    p.catch(() => {})
  }
  ScryNative.bubble.addListener((e) => write(applyBubbleEvent({ pins: getPins(), enabled: isBubbleEnabled() }, e)))
  AppState.addEventListener('change', (s) => s === 'active' && apply())
  subscribe(apply)
  apply()
}
