import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native'

import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { formatPct, formatPrice } from '@/lib/format'
import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'
import { useDiscover } from '../data-access/use-discover'
import { DEFAULT_FILTER, FILTERS, toRows, xrayHref, type Filter } from '../util/discover'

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
            className={`rounded-full px-4 py-2 ${f === filter ? 'bg-neutral-900 dark:bg-neutral-100' : 'bg-neutral-100 dark:bg-neutral-900'}`}
            key={f}
            onPress={() => setFilter(f)}
            testID={`discover-filter-${f}`}
          >
            <Text className={f === filter ? 'font-semibold text-white dark:text-black' : 'text-foreground'}>{t(`discover.filter.${f}`)}</Text>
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
            accessibilityLabel={`${t('discover.open_xray', { name: r.title })}, ${lv ? t(lv.labelKey) : t('discover.unrated')}`}
            accessibilityRole="button"
            className="flex-row items-center justify-between gap-2 rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900"
            key={r.mint}
            onPress={() => router.push(xrayHref(r.mint))}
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
            <View className={`flex-row items-center gap-1 rounded-full px-3 py-1 ${lv?.bgClass ?? 'bg-neutral-200 dark:bg-neutral-800'}`}>
              <Ionicons color={lv?.color ?? '#737373'} name={lv?.icon ?? 'help-circle'} size={18} />
              <Text className={`font-semibold ${lv?.textClass ?? 'text-muted'}`}>{lv ? t(lv.labelKey) : t('discover.unrated')}</Text>
            </View>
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
