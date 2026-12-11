import { ActivityIndicator, Text, View } from 'react-native'
import type { XrayWalletResponse } from '@scry/shared'

import { ellipsify } from '@/features/wallet/util/ellipsify'
import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useXrayWallet } from '../data-access/use-xray-extra'
import { FactGroups } from './fact-groups'

type Token = NonNullable<XrayWalletResponse['token']>

function FreeReceived({ token }: { token: Token }) {
  return (
    <View className="gap-1 rounded-xl bg-amber-100 p-3 dark:bg-amber-950">
      <Text className="font-semibold text-foreground">
        {token.freeReceived ? t('wallet_xray.free.yes') : t('wallet_xray.free.no')}
      </Text>
      <Text className="text-xs text-muted">{t('wallet_xray.free.window', { days: token.windowDays })}</Text>
      {token.freeTransfers.map((x) => (
        <Text className="text-muted" key={x.txHash}>{t('wallet_xray.free.from', { from: ellipsify(x.from, 4), amount: x.amount, at: x.at })}</Text>
      ))}
      <ComputedBySCRY />
    </View>
  )
}

/** Shiller X-Ray кошелька §5.6: PnL, «получил бесплатно», выравнивание по времени поста, мусорные активы. */
export function XrayWalletCard({ address }: { address: string }) {
  const { data, isLoading } = useXrayWallet(address)
  if (isLoading) return <ActivityIndicator />
  if (!data) return <Text className="text-foreground">{t('xray.error')}</Text>

  return (
    <View className="gap-5">
      <Text className="text-lg font-bold text-foreground">{ellipsify(data.address, 4)}</Text>
      <View className="gap-1">
        <Text className="text-foreground">{t('wallet_xray.realized', { usd: formatUsd(data.realizedPnlUsd) })}</Text>
        <Text className="text-foreground">{t('wallet_xray.unrealized', { usd: formatUsd(data.unrealizedPnlUsd) })}</Text>
        {data.profitableShare !== null ? <Text className="text-foreground">{t('wallet_xray.profitable', { pct: Math.round(data.profitableShare * 100) })}</Text> : null}
        <ComputedBySCRY />
      </View>
      {data.token ? <FreeReceived token={data.token} /> : null}
      {data.alignment ? <Text className="text-foreground">{t(data.alignment.headline)}</Text> : null}
      {[...data.topWinners, ...data.topLosers].length ? (
        <View className="gap-1">
          <Text className="text-base font-semibold text-foreground">{t('wallet_xray.top')}</Text>
          {[...data.topWinners, ...data.topLosers].map((p) => (
            <Text className="text-muted" key={p.mint}>{p.symbol ?? ellipsify(p.mint, 4)}: {formatUsd(p.realizedPnlUsd)}</Text>
          ))}
        </View>
      ) : null}
      {data.unpriced.length ? (
        <View className="gap-1">
          <Text className="text-base font-semibold text-foreground">{t('wallet_xray.unpriced')}</Text>
          {data.unpriced.map((u) => <Text className="text-muted" key={u.mint}>{u.symbol ?? ellipsify(u.mint, 4)}: {u.amount}</Text>)}
        </View>
      ) : null}
      <FactGroups facts={data.facts} />
      {data.sources.map((s) => <Text className="text-xs text-muted" key={s.endpoint}>{t('xray.source.line', { endpoint: s.endpoint, at: s.fetchedAt })}</Text>)}
      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
