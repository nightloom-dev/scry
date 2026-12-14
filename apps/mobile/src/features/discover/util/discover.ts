import { ellipsify } from '../../../lib/format'
import { DiscoverFilter, type DiscoverResponse, type Level } from '@scry/shared'

/** Фильтры §5.10 в порядке показа; подпись — `discover.filter.<key>`. */
export const FILTERS = DiscoverFilter.options
export type Filter = (typeof FILTERS)[number]
export const DEFAULT_FILTER: Filter = 'fresh'

export type DiscoverRow = {
  mint: string
  title: string
  name: string
  priceUsd: number | null
  change24hPct: number | null
  level: Level | null
  note: DiscoverResponse['items'][number]['note']
}

/** Ответ API -> строки списка: пустой symbol заменяется именем, дубли mint схлопываются. */
export function toRows(res: DiscoverResponse | undefined): DiscoverRow[] {
  const seen = new Set<string>()
  const out: DiscoverRow[] = []
  for (const i of res?.items ?? []) {
    if (seen.has(i.mint)) continue
    seen.add(i.mint)
    out.push({ mint: i.mint, title: i.symbol || i.name || ellipsify(i.mint), name: i.name, priceUsd: i.priceUsd, change24hPct: i.change24hPct, level: i.level, note: i.note })
  }
  return out
}
