import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'

import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { formatPct, formatPrice } from '@/lib/format'
import { t } from '@/lib/i18n'
import { VerdictBadge } from '@/lib/ui/badge'
import { verdictBadge } from '@/lib/ui/badge-view'
import { EmptyState, ErrorState } from '@/lib/ui/states'
import { FilterChips } from '@/lib/ui/filter-chips'
import { TabPage } from '@/lib/ui/tab-page'
import { Text } from '@/lib/ui/text'
import { color, font, radius, space } from '@/lib/ui/tokens'
import { useDiscover } from '../data-access/use-discover'
import { DEFAULT_FILTER, FILTERS, toRows, type DiscoverRow, type Filter } from '../util/discover'

const OPTIONS = FILTERS.map((f) => ({ value: f, label: t(`discover.filter.${f}`) }))

function Row({ r, onPress }: { r: DiscoverRow; onPress: () => void }) {
  const price = formatPrice(r.priceUsd)
  const pct = r.change24hPct === null ? null : formatPct(r.change24hPct).replace('-', '−')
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

/** Discover §5.10 по макету v2: чипы фильтров, карточки токенов с вердиктом (цвет + текст + иконка), тап -> X-Ray. */
export function DiscoverScreen() {
  const router = useRouter()
  const [filter, setFilter] = useState<Filter>(DEFAULT_FILTER)
  const { data, isLoading, isError, refetch } = useDiscover(filter)
  const rows = toRows(data)
  return (
    <TabPage right={<CoinGeckoAttribution />} title={t('screen.discover.title')}>
      <View style={{ marginTop: space[2] }}>
        <FilterChips label={t('screen.discover.title')} onChange={setFilter} options={OPTIONS} testID="discover-filter" value={filter} />
      </View>
      <View style={{ gap: space[2], marginTop: space[3] }}>
        {isLoading ? <ActivityIndicator accessibilityLabel={t('overlay.loading')} color={color.ink} /> : null}
        {isError ? <ErrorState body={t('discover.error_body')} onRetry={() => void refetch()} title={t('discover.error')} /> : null}
        {!isLoading && !isError && !rows.length ? <EmptyState body={t('discover.empty_body')} title={t('discover.empty')} /> : null}
        {rows.map((r) => (
          <Row key={r.mint} onPress={() => router.push({ pathname: '/xray/token/[mint]', params: { mint: r.mint } })} r={r} />
        ))}
      </View>
      <View style={{ marginTop: space[4] }}>
        <ComputedBySCRY />
      </View>
    </TabPage>
  )
}
