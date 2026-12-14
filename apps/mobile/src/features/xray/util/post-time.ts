import { type ExtractedEntity } from '@scry/shared'

import { t } from '../../../lib/i18n'
import { formatHm, formatShortDate } from '../../../lib/format'

const REL_MS = { m: 60_000, min: 60_000, h: 3_600_000, hr: 3_600_000, d: 86_400_000 } as const

// Limitation: these time formats duplicate TIME_RES in packages/shared/src/entities.ts; a new format there must be added here too.
/** Raw post time from the text ("12:41", "2h", "yesterday") to ISO; null if it cannot be parsed. "HH:MM" is today in local time, or yesterday if that time is still in the future. */
export function parsePostTime(raw: string, now: Date = new Date()): string | null {
  const hm = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw)
  if (hm) {
    const d = new Date(now)
    d.setHours(Number(hm[1]), Number(hm[2]), 0, 0)
    if (d > now) d.setDate(d.getDate() - 1)
    return d.toISOString()
  }
  const rel = /^(\d+)\s?(m|min|h|hr|d)$/i.exec(raw)
  if (rel) return new Date(now.getTime() - Number(rel[1]) * REL_MS[rel[2]!.toLowerCase() as keyof typeof REL_MS]).toISOString()
  if (/^(вчера|yesterday)$/i.test(raw)) return new Date(now.getTime() - REL_MS.d).toISOString()
  return null
}

/** All parsed post times without duplicates, in order of appearance: the candidates for the chips. */
export function postTimeCandidates(entities: ExtractedEntity[], now?: Date): string[] {
  const out = new Set<string>()
  for (const e of entities) if (e.kind === 'post_time') { const ts = parsePostTime(e.value, now); if (ts) out.add(ts) }
  return [...out]
}

/** Manual input: any parsePostTime format or "YYYY-MM-DD HH:MM" (local time); overflowing components, a future time and garbage give null. */
export function parseManualPostTime(raw: string, now: Date = new Date()): string | null {
  const s = raw.trim()
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/.exec(s)
  let ts: string | null
  if (m) {
    const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number]
    const dt = new Date(y, mo - 1, d, h, mi)
    const same = dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d && dt.getHours() === h && dt.getMinutes() === mi
    ts = same ? dt.toISOString() : null
  } else ts = parsePostTime(s, now)
  return ts && new Date(ts) <= now ? ts : null
}

/** Short chip label: "2h ago", "12:41 today", otherwise the date and time without seconds. */
export function formatPostTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso)
  const sec = Math.floor((now.getTime() - d.getTime()) / 1000)
  if (sec >= 0 && sec < 21_600) return t('wallet_xray.post_time.ago', { ago: sec })
  if (d.toDateString() === now.toDateString()) return t('wallet_xray.post_time.today', { hm: formatHm(d) })
  return `${formatShortDate(d)} ${formatHm(d)}`
}
