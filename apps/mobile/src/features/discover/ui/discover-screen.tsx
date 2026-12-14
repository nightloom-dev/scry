import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, View } from 'react-native'

import { CoinGeckoAttribution } from '@/lib/attribution'
import { formatPct, formatPrice } from '@/lib/format'
import { t } from '@/lib/i18n'
import { VerdictBadge } from '@/lib/ui/badge'
import { verdictBadge } from '@/lib/ui/badge-view'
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

/** Скелетон строки: рамка и высота как у Row (2 + 32 + 40 + 12 + 24 = 110), — список не прыгает, когда приходят данные. */
function SkeletonRow() {
  const bar = (w: number | `${number}%`, h = 12) => <View style={{ backgroundColor: color.bg200, borderRadius: radius.sm, height: h, width: w }} />
  return (
    <View style={{ backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, gap: space[3], height: 110, padding: space[4] }}>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3] }}>
        <View style={{ backgroundColor: color.bg200, borderRadius: 18, height: 36, width: 36 }} />
        <View style={{ flex: 1, gap: space[2] }}>{bar('45%', 14)}{bar('30%')}</View>
        {bar(56, 14)}
      </View>
      {bar(96, 20)}
    </View>
  )
}

/** Пустой Stocks: вместо тупика — два тикера, что открываются в RWA X-Ray. */
const STOCK_EXAMPLES = ['NVDA', 'TSLA']

/** Discover §5.10 по макету v2: чипы фильтров, карточки токенов с вердиктом (цвет + текст + иконка), тап -> X-Ray. */
export function DiscoverScreen() {
  const router = useRouter()
  const [filter, setFilter] = useState<Filter>(DEFAULT_FILTER)
  const { data, isLoading, isError, refetch } = useDiscover(filter)
  const rows = toRows(data)
  return (
    <TabPage title={t('screen.discover.title')}>
      <View style={{ marginTop: space[2] }}>
        <FilterChips label={t('screen.discover.title')} onChange={setFilter} options={OPTIONS} testID="discover-filter" value={filter} />
      </View>
      <View style={{ gap: space[2], marginTop: space[3] }}>
        {isLoading ? (
          <View accessibilityLabel={t('overlay.loading')} accessibilityLiveRegion="polite" accessible style={{ gap: space[2] }} testID="discover-skeleton">
            {[0, 1, 2].map((i) => <SkeletonRow key={i} />)}
          </View>
        ) : null}
        {isError ? <ErrorState body={t('discover.error_body')} onRetry={() => void refetch()} title={t('discover.error')} /> : null}
        {!isLoading && !isError && !rows.length ? (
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
