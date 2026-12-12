import Ionicons from '@expo/vector-icons/Ionicons'
import type { XrayWalletResponse } from '@scry/shared'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native'

import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { ellipsify, formatNum, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'
import { useXrayWallet } from '../data-access/use-xray-extra'
import { formatPostTime, parseManualPostTime } from '../util/post-time'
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
          {t('wallet_xray.free.from', { from: ellipsify(x.from, 4), amount: formatNum(x.amount), at: new Date(x.at).toLocaleString() })}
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
      <Text className="text-xs text-muted">{t('wallet_xray.align.post_time', { at: formatPostTime(a.postTs) })}</Text>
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

/** §5.6 п.5: чипы кандидатов времени поста + ручной ввод; выбор → перезапрос X-Ray с новым postTs. */
function PostTimePicker({ times, value, onPick }: { times: string[]; value?: string; onPick: (ts: string) => void }) {
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const apply = () => {
    const ts = parseManualPostTime(text)
    setBad(!ts)
    if (ts) { onPick(ts); setText('') }
  }
  return (
    <View className="gap-2">
      <Text className="font-semibold text-foreground">{t('wallet_xray.post_time.title')}</Text>
      <View className="flex-row flex-wrap gap-2">
        {times.map((ts) => {
          const label = t('wallet_xray.post_time.chip', { at: formatPostTime(ts) })
          const on = ts === value
          return (
            <Pressable accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ selected: on }} className={`rounded-full border px-3 py-1 ${on ? 'border-foreground bg-neutral-200 dark:bg-neutral-800' : 'border-neutral-400'}`} hitSlop={6} key={ts} onPress={() => onPick(ts)}>
              <Text className="text-foreground">{formatPostTime(ts)}</Text>
            </Pressable>
          )
        })}
      </View>
      <View className="flex-row items-center gap-2">
        <TextInput accessibilityLabel={t('wallet_xray.post_time.input')} autoCapitalize="none" autoCorrect={false} className="flex-1 rounded-lg border border-neutral-400 px-3 py-2 text-foreground" onChangeText={(x) => { setText(x); setBad(false) }} onSubmitEditing={apply} placeholder={t('wallet_xray.post_time.input')} value={text} />
        <Pressable accessibilityLabel={t('wallet_xray.post_time.apply')} accessibilityRole="button" className="rounded-lg border border-neutral-400 px-3 py-2" onPress={apply}>
          <Text className="text-foreground">{t('wallet_xray.post_time.apply')}</Text>
        </Pressable>
      </View>
      {bad ? <Text accessibilityLiveRegion="polite" className="text-xs text-muted">{t('wallet_xray.post_time.error')}</Text> : null}
    </View>
  )
}

/** Shiller X-Ray кошелька §5.6: PnL, «получил бесплатно», выравнивание по времени поста (подтверждает пользователь), мусорные активы. */
export function XrayWalletCard({ address, token, postTimes, onReady }: { address: string; token?: string; postTimes?: string[]; onReady?: () => void }) {
  // Время подтверждает пользователь: пока не выбрано, запрос идёт без postTs и alignment не строится (§5.6 п.5).
  const [picked, setPicked] = useState<string | undefined>()
  const [manual, setManual] = useState<string[]>([])
  const times = [...new Set([...(postTimes ?? []), ...manual])]
  const pick = (ts: string) => { setPicked(ts); setManual((m) => (m.includes(ts) ? m : [...m, ts])) }
  return (
    <View className="gap-5">
      {token ? <PostTimePicker onPick={pick} times={times} value={picked} /> : null}
      <WalletBody address={address} onReady={onReady} postTs={token ? picked : undefined} token={token} />
    </View>
  )
}

function WalletBody({ address, token, postTs, onReady }: { address: string; token?: string; postTs?: string; onReady?: () => void }) {
  const { data, isLoading } = useXrayWallet(address, token, postTs)
  useEffect(() => { if (!isLoading) onReady?.() }, [isLoading, onReady])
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
          {data.unpriced.map((u) => <Text className="text-muted" key={u.mint}>{u.symbol ?? ellipsify(u.mint, 4)}: {formatNum(u.amount)}</Text>)}
        </View>
      ) : null}
      <FactGroups facts={data.facts} />
      <SourceLines sources={data.sources} />
      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
