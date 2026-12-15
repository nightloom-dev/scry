import { useEffect, useSyncExternalStore } from 'react'

import { appStorage } from './storage'

/** Recent scan: what was opened in X-Ray. `id` is a mint, wallet address, ticker symbol or RWA query. */
export type RecentScan = { kind: 'token' | 'wallet' | 'ticker' | 'rwa'; id: string; symbol?: string; name?: string; at: number }

export const MAX_RECENT_SCANS = 20
const KEY = 'scry:recent-scans'
const KINDS = ['token', 'wallet', 'ticker', 'rwa']
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

const valid = (x: unknown): x is RecentScan => {
  const s = x as RecentScan
  return !!s && KINDS.includes(s.kind) && typeof s.id === 'string' && !!s.id && typeof s.at === 'number'
}

/** Raw string -> list: garbage is dropped, at most MAX entries. */
export function parseRecentScans(raw: string | undefined): RecentScan[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(v) ? v.filter(valid).slice(0, MAX_RECENT_SCANS) : []
  } catch {
    return []
  }
}

/** New scan goes on top; the same target (kind+id) is replaced, and the label (symbol/name) is kept from the old entry if the new one is empty. */
export function addScan(list: RecentScan[], scan: RecentScan): RecentScan[] {
  const old = list.find((x) => x.kind === scan.kind && x.id === scan.id)
  const merged = { ...scan, ...(scan.symbol ?? old?.symbol ? { symbol: scan.symbol ?? old?.symbol } : {}), ...(scan.name ?? old?.name ? { name: scan.name ?? old?.name } : {}) }
  return [merged, ...list.filter((x) => x !== old)].slice(0, MAX_RECENT_SCANS)
}

// The snapshot is cached by the raw string: useSyncExternalStore needs a stable reference.
let cachedRaw: string | undefined
let cached: RecentScan[] = []
/** Recent scans, newest first. Shared store of the Scan tab and the History "Scans" filter. */
export function getRecentScans(): RecentScan[] {
  const raw = appStorage.getString(KEY)
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cached = parseRecentScans(raw)
  }
  return cached
}

/** Recorded on every X-Ray open (sheet, xray/* routes). */
export function recordScan(scan: Omit<RecentScan, 'at'>, now = Date.now()) {
  appStorage.set(KEY, JSON.stringify(addScan(getRecentScans(), { ...scan, at: now })))
  listeners.forEach((l) => l())
}

export const clearRecentScans = () => {
  appStorage.set(KEY, '[]')
  listeners.forEach((l) => l())
}

export const useRecentScans = () => useSyncExternalStore(subscribe, getRecentScans)

/** Hook for X-Ray screens: once per open (a changed target is a new entry). null means do not record. */
export function useRecordScan(scan: Omit<RecentScan, 'at'> | null) {
  const { kind, id, symbol, name } = scan ?? {}
  useEffect(() => {
    if (kind && id) recordScan({ kind, id, ...(symbol ? { symbol } : {}), ...(name ? { name } : {}) })
  }, [kind, id, symbol, name])
}
