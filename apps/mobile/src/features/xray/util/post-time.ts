import { type ExtractedEntity } from '@scry/shared'

import { t } from '../../../lib/i18n'

const REL_MS = { m: 60_000, min: 60_000, h: 3_600_000, hr: 3_600_000, d: 86_400_000 } as const

// ponytail: форматы времени дублируют TIME_RES в packages/shared/src/entities.ts; при новом формате там — добавить и сюда.
/** Сырое время поста из текста («12:41», «2h», «вчера») → ISO; null — не разобрали. «HH:MM» — сегодня по локальному времени, а если оно в будущем, то вчера. */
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

/** Все разобранные времена поста без дублей, в порядке появления — кандидаты для чипов (§5.6 п.5). */
export function postTimeCandidates(entities: ExtractedEntity[], now?: Date): string[] {
  const out = new Set<string>()
  for (const e of entities) if (e.kind === 'post_time') { const ts = parsePostTime(e.value, now); if (ts) out.add(ts) }
  return [...out]
}

/** Ручной ввод: форматы parsePostTime или «YYYY-MM-DD HH:MM» (локально); переполнение компонентов, будущее и мусор → null. */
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

const hm = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** Короткая подпись чипа (§5.6): «2h ago», «12:41 today», иначе дата и время без секунд. */
export function formatPostTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso)
  const min = Math.floor((now.getTime() - d.getTime()) / 60_000)
  if (min >= 0 && min < 60) return t('wallet_xray.post_time.min_ago', { n: min })
  if (min >= 60 && min < 360) return t('wallet_xray.post_time.h_ago', { n: Math.floor(min / 60) })
  if (d.toDateString() === now.toDateString()) return t('wallet_xray.post_time.today', { hm: hm(d) })
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${hm(d)}`
}
