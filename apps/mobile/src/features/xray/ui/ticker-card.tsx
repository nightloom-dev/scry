import { useEffect } from 'react'
import Ionicons from '@expo/vector-icons/Ionicons'
import type { XrayTickerResponse } from '@scry/shared'
import { Button } from 'heroui-native/button'
import { ActivityIndicator, Text, View } from 'react-native'

import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { ellipsify, formatPrice, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'
import { useXrayTicker } from '../data-access/use-xray-extra'
import { ageOf, originalOf, sortClones } from '../util/xray-views'

type Candidate = XrayTickerResponse['clones'][number]

function CandidateRow({ c }: { c: Candidate }) {
  const age = ageOf(c.ageHours)
  return (
    <View className="gap-1 rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900">
      <Text className="font-semibold text-foreground">{c.name ?? c.symbol} · {ellipsify(c.address, 4)}</Text>
      <Text className="font-semibold text-foreground">{t(`xray.status.${c.status}`)}</Text>
      <Text className="text-muted">
        {t('ticker.row', { price: formatPrice(c.priceUsd), reserve: formatUsd(c.reserveUsd), age: age ? t(age.key, { n: age.n }) : '-', holders: c.holders ?? '-' })}
      </Text>
    </View>
  )
}

/** X-Ray тикера §5.4.2: оригинал и клоны; «Switch to original» открывает карточку токена. */
export function XrayTickerCard({ symbol, onOpenToken, onOpenRwa, onReady }: {
  symbol: string
  onOpenToken: (mint: string) => void
  /** Получает тикер актива: экран RWA ищется по символу (§5.8). */
  onOpenRwa?: (symbol: string) => void
  /** Данные готовы (или ошибка). */
  onReady?: () => void
}) {
  const { data, isLoading } = useXrayTicker(symbol)
  useEffect(() => { if (!isLoading) onReady?.() }, [isLoading, onReady])
  if (isLoading) return <ActivityIndicator />
  if (!data) return <Text className="text-foreground">{t('xray.error')}</Text>

  const original = originalOf(data)
  const caution = LEVEL_VIEW.CAUTION
  return (
    <View className="gap-4">
      <Text className="text-2xl font-extrabold text-foreground">${data.symbol}</Text>
      <Text className="text-foreground">{t('ticker.count', { count: data.count, symbol: data.symbol })}</Text>
      <Text className="text-muted">{t(data.note)}</Text>
      <Text className="text-muted">{t('ticker.found_in_index')}</Text>
      {data.ambiguous ? (
        <View accessibilityLabel={t('ticker.ambiguous')} className={`flex-row items-center gap-2 rounded-xl p-3 ${caution.bgClass}`}>
          <Ionicons color={caution.color} name={caution.icon} size={22} />
          <Text className={`flex-1 font-semibold ${caution.textClass}`}>{t('ticker.ambiguous')}</Text>
        </View>
      ) : null}
      {data.rwaId && onOpenRwa ? (
        <Button onPress={() => onOpenRwa(data.symbol)} variant="secondary"><Button.Label>{t('ticker.open_rwa')}</Button.Label></Button>
      ) : null}
      <ComputedBySCRY />
      {data.canonical ? <CandidateRow c={data.canonical} /> : null}
      {sortClones(data.clones).map((c) => <CandidateRow c={c} key={c.address} />)}
      {original ? <Button onPress={() => onOpenToken(original)}><Button.Label>{t('ticker.switch_original')}</Button.Label></Button> : null}
      <Text className="text-xs text-muted">{t('xray.source.line', { endpoint: t('ticker.source'), at: data.dataAsOf })}</Text>
      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
