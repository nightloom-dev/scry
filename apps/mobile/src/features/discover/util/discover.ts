import { ellipsify } from '../../../lib/format'
import { DiscoverFilter, type DiscoverResponse, type Level } from '@scry/shared'

/** Filters in display order; the label is `discover.filter.<key>`. */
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

/** API response -> list rows: an empty symbol is replaced by the name, duplicate mints are collapsed. */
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
