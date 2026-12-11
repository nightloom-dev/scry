import Ionicons from '@expo/vector-icons/Ionicons'
import { ActivityIndicator, Text, View } from 'react-native'

import { ellipsify } from '@/features/wallet/util/ellipsify'
import { CoinGeckoAttribution } from '@/lib/attribution'
import { formatPct, formatPrice, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'
import { useXrayRwa } from '../data-access/use-xray-extra'
import { premiumWarn, sortRwaTokens } from '../util/xray-views'

/** X-Ray RWA §5.8: токены актива на Solana, премия к агрегированной цене, «биржа закрыта». */
export function XrayRwaCard({ query, onOpenToken }: { query: string; onOpenToken?: (mint: string) => void }) {
  const { data, isLoading } = useXrayRwa(query)
  if (isLoading) return <ActivityIndicator />
  if (!data) return <Text className="text-foreground">{t('xray.error')}</Text>

  const caution = LEVEL_VIEW.CAUTION
  return (
    <View className="gap-4">
      <Text className="text-2xl font-extrabold text-foreground">{data.asset.name} ({data.asset.symbol})</Text>
      <Text className="text-foreground">{t('rwa.aggregated', { price: formatPrice(data.aggregatedPriceUsd) })}</Text>
      {data.marketClosed ? (
        <View className={`gap-1 rounded-xl p-3 ${caution.bgClass}`}>
          <View className="flex-row items-center gap-2">
            <Ionicons color={caution.color} name={caution.icon} size={22} />
            <Text className={`font-semibold ${caution.textClass}`}>{t('rwa.market_closed')}</Text>
          </View>
          <Text className="text-muted">{t('rwa.market_closed.hint')}</Text>
        </View>
      ) : null}
      {sortRwaTokens(data.tokens).map((tk) => {
        const warn = premiumWarn(tk.premiumPct, data.marketClosed)
        return (
          <View className="gap-1 rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900" key={tk.mint}>
            <Text className="font-semibold text-foreground">{tk.symbol} · {tk.issuer} · {ellipsify(tk.mint, 4)}</Text>
            <Text className="text-muted">{formatPrice(tk.priceUsd)} · {t('rwa.liquidity', { usd: formatUsd(tk.topPoolReserveUsd) })}</Text>
            <Text className={warn ? `font-semibold ${caution.textClass}` : 'text-muted'}>
              {t('rwa.premium', { pct: tk.premiumPct === null ? '-' : formatPct(tk.premiumPct) })}{warn ? ` · ${t('rwa.premium.warn')}` : ''}
            </Text>
            {onOpenToken ? <Text accessibilityRole="link" className="text-foreground underline" onPress={() => onOpenToken(tk.mint)}>{t('rwa.open_token')}</Text> : null}
          </View>
        )
      })}
      {data.sources.map((s) => <Text className="text-xs text-muted" key={s.endpoint}>{t('xray.source.line', { endpoint: s.endpoint, at: s.fetchedAt })}</Text>)}
      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
