import Ionicons from '@expo/vector-icons/Ionicons'
import type { XrayWalletResponse } from '@scry/shared'
import { ActivityIndicator, Text, View } from 'react-native'

import { ellipsify } from '@/features/wallet/util/ellipsify'
import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'
import { useXrayWallet } from '../data-access/use-xray-extra'
import { FactGroups, SourceLines } from './fact-groups'

type Token = NonNullable<XrayWalletResponse['token']>
type Alignment = NonNullable<XrayWalletResponse['alignment']>

/** §5.6 п.2: флаг «получил бесплатно» — CAUTION (иконка+текст), иначе нейтральный блок. */
function FreeReceived({ token }: { token: Token }) {
  const lv = LEVEL_VIEW.CAUTION
  return (
    <View className={`gap-1 rounded-xl p-3 ${token.freeReceived ? lv.bgClass : 'bg-neutral-100 dark:bg-neutral-900'}`}>
      {token.freeReceived ? (
        <View className="flex-row items-center gap-2">
          <Ionicons color={lv.color} name={lv.icon} size={22} />
          <Text className={`flex-1 font-semibold ${lv.textClass}`}>{t('wallet_xray.free.yes')}</Text>
        </View>
      ) : <Text className="font-semibold text-foreground">{t('wallet_xray.free.no')}</Text>}
      <Text className="text-xs text-muted">{t('wallet_xray.free.window', { days: token.windowDays })}</Text>
      {token.freeTransfers.map((x) => (
        <Text className="text-muted" key={x.txHash}>
          {t('wallet_xray.free.from', { from: ellipsify(x.from, 4), amount: x.amount.toLocaleString('en-US'), at: new Date(x.at).toLocaleString() })}
        </Text>
      ))}
      <ComputedBySCRY />
    </View>
  )
}

function AlignmentBlock({ a }: { a: Alignment }) {
  const danger = LEVEL_VIEW.DANGER
  return (
    <View className="gap-1">
      <Text className="font-semibold text-foreground">{t(a.headline)}</Text>
      <Text className="text-xs text-muted">{t('wallet_xray.align.post_time', { at: new Date(a.postTs).toLocaleString() })}</Text>
      <Text className="text-muted">{t('wallet_xray.align.sells', { n: a.sellsAfterPost, pct: a.sellsAfterPostPct })}</Text>
      {a.sellingNow ? (
        <View accessibilityLabel={t('wallet_xray.align.selling_now')} className="flex-row items-center gap-2">
          <Ionicons color={danger.color} name={danger.icon} size={22} />
          <Text className={`font-semibold ${danger.textClass}`}>{t('wallet_xray.align.selling_now')}</Text>
        </View>
      ) : null}
      <ComputedBySCRY />
    </View>
  )
}

function PnlList({ titleKey, items }: { titleKey: string; items: XrayWalletResponse['topWinners'] }) {
  if (!items.length) return null
  return (
    <View className="gap-1">
      <Text className="text-base font-semibold text-foreground">{t(titleKey)}</Text>
      {items.map((p) => <Text className="text-muted" key={p.mint}>{p.symbol ?? ellipsify(p.mint, 4)}: {formatUsd(p.realizedPnlUsd)}</Text>)}
    </View>
  )
}

/** Shiller X-Ray кошелька §5.6: PnL, «получил бесплатно», выравнивание по времени поста, мусорные активы. */
export function XrayWalletCard({ address, token, postTs }: { address: string; token?: string; postTs?: string }) {
  const { data, isLoading } = useXrayWallet(address, token, postTs)
  if (isLoading) return <ActivityIndicator />
  if (!data) return <Text className="text-foreground">{t('xray.error')}</Text>

  return (
    <View className="gap-5">
      <Text className="text-lg font-bold text-foreground">{ellipsify(data.address, 4)}</Text>
      {/* PnL — поле CoinGecko, без «Computed by SCRY»; доля прибыльных считается SCRY. */}
      <View className="gap-1">
        <Text className="text-foreground">{t('wallet_xray.realized', { usd: formatUsd(data.realizedPnlUsd) })}</Text>
        <Text className="text-foreground">{t('wallet_xray.unrealized', { usd: formatUsd(data.unrealizedPnlUsd) })}</Text>
        {data.profitableShare !== null ? (
          <View className="gap-1">
            <Text className="text-foreground">{t('wallet_xray.profitable', { pct: Math.round(data.profitableShare * 100) })}</Text>
            <ComputedBySCRY />
          </View>
        ) : null}
      </View>
      {data.token ? <FreeReceived token={data.token} /> : null}
      {data.alignment ? <AlignmentBlock a={data.alignment} /> : null}
      <PnlList items={data.topWinners} titleKey="wallet_xray.winners" />
      <PnlList items={data.topLosers} titleKey="wallet_xray.losers" />
      {data.unpriced.length ? (
        <View className="gap-1">
          <Text className="text-base font-semibold text-foreground">{t('wallet_xray.unpriced')}</Text>
          {data.unpriced.map((u) => <Text className="text-muted" key={u.mint}>{u.symbol ?? ellipsify(u.mint, 4)}: {u.amount.toLocaleString('en-US')}</Text>)}
        </View>
      ) : null}
      <FactGroups facts={data.facts} />
      <SourceLines sources={data.sources} />
      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
