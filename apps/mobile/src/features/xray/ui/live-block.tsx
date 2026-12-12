import { Text, View } from 'react-native'

import { formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { buyerShare, isInsiderSelling, type LiveState } from '../util/live-stream'

/** Полоса баланса покупателей/продавцов m5 и лента сделок (§4.6); пока нет ни статистики, ни сделок — пусто. */
export function LiveBlock({ state }: { state: LiveState }) {
  const { stats, trades } = state
  if (state.closed || (!stats && !trades.length)) return null
  const share = buyerShare(stats)
  return (
    <View className="gap-2 rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900" testID="xray-live">
      <Text className="font-semibold text-foreground">{t('xray.live.title')}</Text>
      {stats ? (
        <View className="gap-1">
          <View className="h-2 flex-row overflow-hidden rounded-full bg-red-500">
            <View className="bg-green-500" style={{ width: `${Math.round(share * 100)}%` }} />
          </View>
          <View className="flex-row justify-between">
            <Text className="text-xs text-muted">{t('xray.live.buyers', { n: stats.buyers5m })}</Text>
            <Text className="text-xs text-muted">{t('xray.live.sellers', { n: stats.sellers5m })}</Text>
          </View>
        </View>
      ) : null}
      {trades.map((tr) => {
        const insider = isInsiderSelling(tr)
        return (
          <View className="flex-row items-center justify-between" key={tr.tx} testID={insider ? 'xray-live-insider' : undefined}>
            <Text className={insider ? 'font-bold text-red-600' : 'text-muted'}>
              {t(tr.side === 'buy' ? 'xray.live.trade_buy' : 'xray.live.trade_sell', { usd: formatUsd(tr.usd) })}
            </Text>
            {insider ? <Text className="font-bold text-red-600">{t('xray.live.insider_selling')}</Text> : null}
          </View>
        )
      })}
    </View>
  )
}
