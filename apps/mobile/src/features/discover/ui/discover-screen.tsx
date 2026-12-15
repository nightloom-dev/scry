import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, View } from 'react-native'

import { CoinGeckoAttribution } from '@/lib/attribution'
import { formatPct, formatPrice } from '@/lib/format'
import { t } from '@/lib/i18n'
import { VerdictBadge } from '@/lib/ui/badge'
import { verdictBadge } from '@/lib/ui/badge-view'
import { loadState } from '@/lib/ui/load-state'
import { Bone, SkeletonRegion } from '@/lib/ui/skeleton'
import { EmptyState, ErrorState } from '@/lib/ui/states'
import { Chip, FilterChips } from '@/lib/ui/controls'
import { TabPage } from '@/lib/ui/tab-page'
import { Text } from '@/lib/ui/text'
import { color, font, radius, space } from '@/lib/ui/tokens'
import { useDiscover } from '../data-access/use-discover'
import { DEFAULT_FILTER, FILTERS, toRows, type DiscoverRow, type Filter } from '../util/discover'

const OPTIONS = FILTERS.map((f) => ({ value: f, label: t(`discover.filter.${f}`) }))

function Row({ r, onPress }: { r: DiscoverRow; onPress: () => void }) {
  const price = formatPrice(r.priceUsd)
  const pct = r.change24hPct === null ? null : formatPct(r.change24hPct)
  const note = r.note ? t(r.note) : null
  return (
    <Pressable
      accessibilityLabel={[t('discover.open_xray', { name: r.title }), price, pct, note, t(verdictBadge(r.level).labelKey)].filter(Boolean).join(', ')}
      accessibilityRole="button"
      onPress={onPress}
      style={{ backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, padding: space[4] }}
      testID="discover-item"
    >
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3] }}>
        <View style={{ alignItems: 'center', backgroundColor: color.bg200, borderColor: color.line, borderRadius: 18, borderWidth: 1, height: 36, justifyContent: 'center', width: 36 }}>
          <Text tone="inkMuted" variant="data">{r.title.replace('$', '').charAt(0).toUpperCase()}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ fontFamily: font.semibold }}>{r.title}</Text>
          {r.name ? <Text numberOfLines={1} tone="inkFaint" variant="label">{r.name}</Text> : null}
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text variant="data">{price}</Text>
          {pct ? <Text tone={r.change24hPct !== null && r.change24hPct < 0 ? 'inkMuted' : 'ink'} variant="label">{pct}</Text> : null}
        </View>
      </View>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3], marginTop: space[3] }}>
        <VerdictBadge level={r.level} />
        {note ? <Text numberOfLines={1} style={{ flex: 1 }} tone="inkMuted" variant="bodySm">{note}</Text> : null}
      </View>
    </Pressable>
  )
}

/** Row skeleton: border and height match Row (2 + 32 + 40 + 12 + 24 = 110) so the list does not jump when data arrives. */
function SkeletonRow() {
  return (
    <View style={{ backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, gap: space[3], height: 110, padding: space[4] }}>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3] }}>
        <Bone h={36} round w={36} />
        <View style={{ flex: 1, gap: space[2] }}><Bone h={14} w="45%" /><Bone w="30%" /></View>
        <Bone h={14} w={56} />
      </View>
      <Bone h={20} w={96} />
    </View>
  )
}

/** Empty Stocks: instead of a dead end, two tickers that open in RWA X-Ray. */
const STOCK_EXAMPLES = ['NVDA', 'TSLA']

/** Discover: filter chips and token cards with a verdict (color + text + icon); tap -> X-Ray. */
export function DiscoverScreen() {
  const router = useRouter()
  const [filter, setFilter] = useState<Filter>(DEFAULT_FILTER)
  const { data, isLoading, isError, refetch } = useDiscover(filter)
  const rows = toRows(data)
  const state = loadState({ pending: isLoading, failed: isError, count: rows.length })
  return (
    <TabPage title={t('screen.discover.title')}>
      <View style={{ marginTop: space[2] }}>
        <FilterChips label={t('screen.discover.title')} onChange={setFilter} options={OPTIONS} testID="discover-filter" value={filter} />
      </View>
      <View style={{ gap: space[2], marginTop: space[3] }}>
        {state === 'loading' ? (
          <SkeletonRegion style={{ gap: space[2] }} testID="discover-skeleton">
            {[0, 1, 2].map((i) => <SkeletonRow key={i} />)}
          </SkeletonRegion>
        ) : null}
        {isError ? <ErrorState body={t('discover.error_body')} onRetry={() => void refetch()} title={t('discover.error')} /> : null}
        {state === 'empty' ? (
          filter === 'stocks' ? (
            <View>
              <EmptyState body={t('discover.empty_stocks_body')} title={t('discover.empty_stocks')} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
                {STOCK_EXAMPLES.map((sym) => (
                  <Chip a11yLabel={t('discover.stock_open', { sym: `$${sym}` })} key={sym} label={`$${sym}`} on={false} onPress={() => router.push({ pathname: '/xray/rwa/[id]', params: { id: sym } })} testID={`discover-stock-${sym}`} />
                ))}
              </View>
            </View>
          ) : (
            <EmptyState body={t('discover.empty_body')} title={t('discover.empty')} />
          )
        ) : null}
        {rows.map((r) => (
          <Row key={r.mint} onPress={() => router.push({ pathname: '/xray/token/[mint]', params: { mint: r.mint } })} r={r} />
        ))}
      </View>
      <View style={{ marginTop: space[4] }}>
        <CoinGeckoAttribution variant="footer" />
      </View>
    </TabPage>
  )
}
