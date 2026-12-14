import { useEffect, useSyncExternalStore } from 'react'

import { appStorage } from './storage'

/** Недавний скан: что открыли в X-Ray. `id` — mint, адрес кошелька, символ тикера или запрос RWA. */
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

/** Сырая строка → список: мусор отбрасывается, не больше MAX. */
export function parseRecentScans(raw: string | undefined): RecentScan[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(v) ? v.filter(valid).slice(0, MAX_RECENT_SCANS) : []
  } catch {
    return []
  }
}

/** Новый скан наверх; тот же объект (kind+id) заменяется, подпись (symbol/name) берётся из старой записи, если новая пуста. */
export function addScan(list: RecentScan[], scan: RecentScan): RecentScan[] {
  const old = list.find((x) => x.kind === scan.kind && x.id === scan.id)
  const merged = { ...scan, ...(scan.symbol ?? old?.symbol ? { symbol: scan.symbol ?? old?.symbol } : {}), ...(scan.name ?? old?.name ? { name: scan.name ?? old?.name } : {}) }
  return [merged, ...list.filter((x) => x !== old)].slice(0, MAX_RECENT_SCANS)
}

// Снимок кэшируем по сырой строке: useSyncExternalStore требует стабильной ссылки.
let cachedRaw: string | undefined
let cached: RecentScan[] = []
/** Недавние сканы, новые первыми. Общий стор вкладки Scan и фильтра History «Scans». */
export function getRecentScans(): RecentScan[] {
  const raw = appStorage.getString(KEY)
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cached = parseRecentScans(raw)
  }
  return cached
}

/** Запись при каждом открытии X-Ray (шторка, маршруты xray/*). */
export function recordScan(scan: Omit<RecentScan, 'at'>, now = Date.now()) {
  appStorage.set(KEY, JSON.stringify(addScan(getRecentScans(), { ...scan, at: now })))
  listeners.forEach((l) => l())
}

export const clearRecentScans = () => {
  appStorage.set(KEY, '[]')
  listeners.forEach((l) => l())
}

export const useRecentScans = () => useSyncExternalStore(subscribe, getRecentScans)

/** Хук для экранов X-Ray: один раз на открытие (смена цели — новая запись). null — не писать. */
export function useRecordScan(scan: Omit<RecentScan, 'at'> | null) {
  const { kind, id, symbol, name } = scan ?? {}
  useEffect(() => {
    if (kind && id) recordScan({ kind, id, ...(symbol ? { symbol } : {}), ...(name ? { name } : {}) })
  }, [kind, id, symbol, name])
}
