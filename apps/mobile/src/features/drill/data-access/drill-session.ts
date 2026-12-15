import { useSyncExternalStore } from 'react'
import type { DrillSetupResponse } from '@scry/shared'

import { appStorage } from '@/lib/storage'
import { parseDrillSession, parseTour, safeJson, type DrillSession, type TourRecord, type TourResult } from '../util/judge-tour'

const SESSION_KEY = 'scry:drill-session'
const TOUR_KEY = 'scry:judge-tour'
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
const emit = () => listeners.forEach((l) => l())

// useSyncExternalStore needs a stable snapshot: cache the parsed value per raw string.
const cache = new Map<string, { raw: string | undefined; key: string; value: unknown }>()
function read<T>(key: string, parse: (raw: string | undefined) => T, salt = ''): T {
  const raw = appStorage.getString(key)
  const hit = cache.get(key)
  if (hit && hit.raw === raw && hit.key === salt) return hit.value as T
  const value = parse(raw)
  cache.set(key, { raw, key: salt, value })
  return value
}

const readSession = (wallet: string | undefined) => read(SESSION_KEY, (r) => parseDrillSession(r, wallet, Date.now()), wallet ?? '')
const readTour = () => read(TOUR_KEY, (r) => parseTour(r, Date.now()))

/** The drill the wallet has already set up (and maybe started): shared by the Judge Tour and the Drill screen, survives a restart. */
export const useDrillSession = (wallet: string | undefined) => useSyncExternalStore(subscribe, () => readSession(wallet))
export const useTourRecord = () => useSyncExternalStore(subscribe, readTour)

export function saveDrillSetup(wallet: string, setup: DrillSetupResponse) {
  const s: DrillSession = { wallet, at: Date.now(), setup }
  appStorage.set(SESSION_KEY, JSON.stringify(s))
  emit()
}

export function markDrillStarted(wallet: string) {
  const s = readSession(wallet)
  if (!s || s.startedAt) return
  appStorage.set(SESSION_KEY, JSON.stringify({ ...s, startedAt: Date.now() }))
  emit()
}

/** The Red Phone call for this drill has rung: a restart must not ring it again. */
export function markDrillRang(wallet: string) {
  const s = readSession(wallet)
  if (!s || s.rangAt) return
  appStorage.set(SESSION_KEY, JSON.stringify({ ...s, rangAt: Date.now() }))
  emit()
}

export function clearDrillSession() {
  appStorage.remove(SESSION_KEY)
  emit()
}

export function startTour(now = Date.now()) {
  if (readTour()) return
  appStorage.set(TOUR_KEY, JSON.stringify({ startedAt: now } satisfies TourRecord))
  emit()
}

export function finishTour(result: TourResult, now = Date.now()) {
  const t = readTour()
  if (!t || t.finishedAt) return
  appStorage.set(TOUR_KEY, JSON.stringify({ ...t, finishedAt: now, result } satisfies TourRecord))
  emit()
}

/** Starts over: forgets the tour record. A drill that never started is kept and reused (the server allows one per 10 minutes). */
export function resetTour() {
  appStorage.remove(TOUR_KEY)
  const raw = appStorage.getString(SESSION_KEY)
  if ((safeJson(raw) as { startedAt?: number } | null)?.startedAt) appStorage.remove(SESSION_KEY)
  emit()
}
