import type { XrayTickerResponse } from '@scry/shared'
import { Button } from 'heroui-native/button'
import { ActivityIndicator, Text, View } from 'react-native'

import { ellipsify } from '@/features/wallet/util/ellipsify'
import { CoinGeckoAttribution } from '@/lib/attribution'
import { formatPrice, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useXrayTicker } from '../data-access/use-xray-extra'
import { originalOf, sortClones, formatAge } from '../util/xray-views'

type Candidate = XrayTickerResponse['clones'][number]

function CandidateRow({ c }: { c: Candidate }) {
  return (
    <View className="gap-1 rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900">
      <Text className="font-semibold text-foreground">{t(`xray.status.${c.status}`)} · {c.name ?? c.symbol} · {ellipsify(c.address, 4)}</Text>
      <Text className="text-muted">
        {t('ticker.row', { price: formatPrice(c.priceUsd), reserve: formatUsd(c.reserveUsd), age: formatAge(c.ageHours), holders: c.holders ?? '-' })}
      </Text>
    </View>
  )
}

/** X-Ray тикера §5.4.2: оригинал и клоны; «Switch to original» открывает карточку токена. */
export function XrayTickerCard({ symbol, onOpenToken, onOpenRwa }: {
  symbol: string
  onOpenToken: (mint: string) => void
  onOpenRwa?: (id: string) => void
}) {
  const { data, isLoading } = useXrayTicker(symbol)
  if (isLoading) return <ActivityIndicator />
  if (!data) return <Text className="text-foreground">{t('xray.error')}</Text>

  const original = originalOf(data)
  return (
    <View className="gap-4">
      <Text className="text-2xl font-extrabold text-foreground">${data.symbol}</Text>
      <Text className="text-foreground">{t('ticker.count', { count: data.count, symbol: data.symbol })}</Text>
      <Text className="text-muted">{t(data.note)}</Text>
      {data.ambiguous ? <Text className="font-semibold text-amber-700 dark:text-amber-400">{t('ticker.ambiguous')}</Text> : null}
      {data.rwaId && onOpenRwa ? (
        <Button onPress={() => onOpenRwa(data.rwaId!)} variant="secondary"><Button.Label>{t('ticker.open_rwa')}</Button.Label></Button>
      ) : null}
      {data.canonical ? <CandidateRow c={data.canonical} /> : null}
      {sortClones(data.clones).map((c) => <CandidateRow c={c} key={c.address} />)}
      {original ? <Button onPress={() => onOpenToken(original)}><Button.Label>{t('ticker.switch_original')}</Button.Label></Button> : null}
      <Text className="text-xs text-muted">{t('xray.source.line', { endpoint: t('ticker.source'), at: data.dataAsOf })}</Text>
      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
