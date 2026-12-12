import type { Incident } from '@scry/shared'

import type { StoredReceipt } from '../../receipt/util/receipts'

/** История: новые сверху. */
export const sortIncidents = (list: Incident[]): Incident[] => [...list].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))

/** Голосовая почта §4.10 п.6: инциденты, где звонок пропущен (`call === 'missed'`), новые сверху. */
export const missedCalls = (list: Incident[]): Incident[] => sortIncidents(list.filter((i) => i.call === 'missed'))

export type HistoryFilter = 'all' | 'receipts' | 'incidents' | 'voicemail'
export const HISTORY_FILTERS: HistoryFilter[] = ['all', 'receipts', 'incidents', 'voicemail']

/** Строка ленты: инцидент, пропущенный звонок (голосовая почта) или локальная квитанция. */
export type HistoryEntry =
  | { kind: 'incident' | 'voicemail'; id: string; at: number; incident: Incident }
  | { kind: 'receipt'; id: string; at: number; receipt: StoredReceipt }

const FILTER_KIND = { receipts: 'receipt', incidents: 'incident', voicemail: 'voicemail' } as const

/** Лента по фильтру, новые сверху. Пропущенный звонок — `voicemail`, не `incident`. */
export function buildEntries(incidents: Incident[], receipts: StoredReceipt[], filter: HistoryFilter): HistoryEntry[] {
  const out: HistoryEntry[] = [
    ...incidents.map((i): HistoryEntry => ({ kind: i.call === 'missed' ? 'voicemail' : 'incident', id: i.id, at: Date.parse(i.createdAt), incident: i })),
    ...receipts.map((r): HistoryEntry => ({ kind: 'receipt', id: r.hash, at: Date.parse(r.payload.issuedAt), receipt: r })),
  ]
  return out.filter((e) => filter === 'all' || e.kind === FILTER_KIND[filter]).sort((a, b) => b.at - a.at)
}

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Группы подряд по локальным суткам: `today`, `yesterday`, иначе локальная дата YYYY-MM-DD. */
export function groupByDay(entries: HistoryEntry[], now: Date): { day: string; entries: HistoryEntry[] }[] {
  const today = dayKey(now)
  const yesterday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
  const groups: { day: string; entries: HistoryEntry[] }[] = []
  for (const e of entries) {
    const k = dayKey(new Date(e.at))
    const day = k === today ? 'today' : k === yesterday ? 'yesterday' : k
    const last = groups.at(-1)
    if (last?.day === day) last.entries.push(e)
    else groups.push({ day, entries: [e] })
  }
  return groups
}
