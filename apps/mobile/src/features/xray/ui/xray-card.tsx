import Ionicons from '@expo/vector-icons/Ionicons'
import type { Fact, XrayTokenResponse } from '@scry/shared'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { Button } from 'heroui-native/button'
import { useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'

import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { t } from '@/lib/i18n'
import { useXrayToken } from '../data-access/use-xray-token'
import { groupFacts, LEVEL_VIEW } from '../util/xray-card'

const usd = (n: number | null) => (n === null ? '-' : `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`)

function FactRow({ fact }: { fact: Fact }) {
  const [open, setOpen] = useState(false)
  return (
    <View className="gap-1">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="flex-1 text-foreground">{t(fact.title)}</Text>
        <Pressable accessibilityLabel={t('xray.source.label')} accessibilityRole="button" hitSlop={8} onPress={() => setOpen(!open)}>
          <Ionicons color="#737373" name="information-circle-outline" size={20} />
        </Pressable>
      </View>
      {fact.detail ? <Text className="text-muted">{t(fact.detail)}</Text> : null}
      {open ? fact.sources.map((s) => (
        <Text className="text-xs text-muted" key={s.endpoint + s.fetchedAt}>
          {t('xray.source.line', { endpoint: s.endpoint, at: s.fetchedAt })}
        </Text>
      )) : null}
    </View>
  )
}

function Personal({ p }: { p: NonNullable<XrayTokenResponse['personal']> }) {
  return (
    <View className="gap-1 rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900">
      <Text className="font-semibold text-foreground">{t('xray.personal.title')}</Text>
      <Text className="text-muted">{t('xray.personal.holding', { amount: p.holdingAmount })}</Text>
      <Text className="text-muted">{t('xray.personal.avg_entry', { usd: usd(p.avgEntryUsd) })}</Text>
      <Text className="text-muted">{t('xray.personal.pnl', { usd: usd(p.pnlUsd) })}</Text>
      <Text className="text-muted">{t('xray.personal.portfolio', { usd: usd(p.portfolioValueUsd) })}</Text>
    </View>
  )
}

/** Карточка X-Ray токена §4.6: общая для маршрута xray/token/[mint] и шторки overlay. */
export function XrayTokenCard({ mint }: { mint: string }) {
  const wallet = useMobileWallet().account?.address
  const { data, verdict, refined, isLoading, error } = useXrayToken(mint, wallet)

  if (isLoading) return <ActivityIndicator />
  if (!data || !verdict) return <Text className="text-foreground">{error ? error.message : t('xray.error')}</Text>

  const lv = LEVEL_VIEW[verdict.level]
  const { token } = data
  return (
    <View className="gap-6">
      <View className={`gap-2 rounded-2xl p-4 ${lv.bgClass}`}>
        <Text className="text-lg font-bold text-foreground">{token.name} ({token.symbol})</Text>
        <Text className="text-muted">
          {t(`xray.status.${verdict.status}`)} · {usd(token.priceUsd)}
          {token.change24hPct !== null ? ` · ${token.change24hPct > 0 ? '+' : ''}${token.change24hPct}%` : ''}
        </Text>
        <View accessibilityLabel={t(lv.labelKey)} className="flex-row items-center gap-2">
          <Ionicons className={lv.textClass} name={lv.icon} size={28} />
          <Text className={`text-2xl font-extrabold ${lv.textClass}`}>{t(lv.labelKey)}</Text>
        </View>
        <Text className="text-foreground">{t(verdict.headline)}</Text>
        {verdict.partial ? <Text className="text-xs text-muted">{t('xray.partial')}</Text> : null}
        {refined ? <Text className="text-xs text-muted">{t('xray.refined')}</Text> : null}
        <View className="flex-row flex-wrap gap-2">
          <ComputedBySCRY />
          <CoinGeckoAttribution variant="badge" />
        </View>
      </View>

      {groupFacts(verdict.facts).map((g) => (
        <View className="gap-3" key={g.group}>
          <Text className="text-base font-semibold text-foreground">{t(g.titleKey)}</Text>
          {g.facts.map((f) => <FactRow fact={f} key={f.rule} />)}
        </View>
      ))}

      {data.personal ? <Personal p={data.personal} /> : null}

      {/* ponytail: заглушки, реальные действия — scry-0ow.12 */}
      <View className="gap-2">
        <Button isDisabled={!token.guardSupported}><Button.Label>{t('xray.action.buy_arm')}</Button.Label></Button>
        <Button variant="secondary"><Button.Label>{t('xray.action.watch')}</Button.Label></Button>
        <Button variant="secondary"><Button.Label>{t('xray.action.share')}</Button.Label></Button>
      </View>

      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
