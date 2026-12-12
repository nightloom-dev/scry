import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native'

import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { formatPct, formatPrice } from '@/lib/format'
import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'
import { chip, chipText } from '@/lib/ui/chip'
import { LevelBadge } from '@/lib/ui/level-badge'
import { useDiscover } from '../data-access/use-discover'
import { DEFAULT_FILTER, FILTERS, toRows, type Filter } from '../util/discover'

/** Discover §5.10: чипы фильтров, список токенов с вердиктом (цвет + текст + иконка), тап -> X-Ray. */
export function DiscoverScreen() {
  const router = useRouter()
  const [filter, setFilter] = useState<Filter>(DEFAULT_FILTER)
  const { data, isLoading, isError } = useDiscover(filter)
  const rows = toRows(data)
  return (
    <View className="gap-3">
      <ScrollView contentContainerClassName="gap-2" horizontal showsHorizontalScrollIndicator={false}>
        {FILTERS.map((f) => (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: f === filter }}
            className={chip(f === filter)}
            key={f}
            onPress={() => setFilter(f)}
            testID={`discover-filter-${f}`}
          >
            <Text className={chipText(f === filter)}>{t(`discover.filter.${f}`)}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {isLoading ? <ActivityIndicator accessibilityLabel={t('overlay.loading')} /> : null}
      {isError ? <Text className="text-foreground">{t('discover.error')}</Text> : null}
      {!isLoading && !isError && !rows.length ? <Text className="text-muted">{t('discover.empty')}</Text> : null}
      {rows.map((r) => {
        const lv = r.level ? LEVEL_VIEW[r.level] : undefined
        return (
          <Pressable
            accessibilityLabel={[t('discover.open_xray', { name: r.title }), formatPrice(r.priceUsd), r.change24hPct === null ? '' : formatPct(r.change24hPct), r.note ? t(r.note) : '', lv ? t(lv.labelKey) : t('level.unrated')].filter(Boolean).join(', ')}
            accessibilityRole="button"
            className="flex-row items-center justify-between gap-2 rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900"
            key={r.mint}
            onPress={() => router.push({ pathname: '/xray/token/[mint]', params: { mint: r.mint } })}
            testID="discover-item"
          >
            <View className="flex-1">
              <Text className="font-semibold text-foreground">{r.title}</Text>
              <Text className="text-muted">
                {formatPrice(r.priceUsd)}
                {r.change24hPct === null ? '' : `  ${formatPct(r.change24hPct)}`}
              </Text>
              {r.note ? <Text className="text-muted">{t(r.note)}</Text> : null}
            </View>
            <LevelBadge level={r.level} />
          </Pressable>
        )
      })}
      <View className="flex-row items-center gap-2">
        <CoinGeckoAttribution variant="badge" />
        <ComputedBySCRY />
      </View>
    </View>
  )
}
