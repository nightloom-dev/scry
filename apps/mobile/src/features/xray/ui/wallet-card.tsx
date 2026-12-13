import type { XrayWalletResponse } from '@scry/shared'
import { useEffect, useState } from 'react'
import { ActivityIndicator, TextInput, View } from 'react-native'

import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { ellipsify, formatNum, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Glyph } from '@/lib/ui/badge'
import { Button } from '@/lib/ui/button'
import { Card } from '@/lib/ui/card'
import { FilterChips } from '@/lib/ui/controls'
import { FactList, FactRow } from '@/lib/ui/fact-row'
import { Text } from '@/lib/ui/text'
import { color, font, radius, space, typography } from '@/lib/ui/tokens'
import { walletTradeOf } from '../util/live-stream'
import { useXrayWallet } from '../data-access/use-xray-extra'
import { formatPostTime, parseManualPostTime } from '../util/post-time'
import { FactsSection } from './facts-section'
import { SourceLines } from './fact-groups'
import { walletView } from '../util/wallet-view'
import { WalletHeader, WalletRows } from './wallet-parts'
import { RecentTrades } from './live-block'
import { WalletBlocks, WalletVerdict } from './wallet-blocks'

type Token = NonNullable<XrayWalletResponse['token']>
type Alignment = NonNullable<XrayWalletResponse['alignment']>

/** §5.6 п.2: флаг «получил бесплатно» — caution (иконка+текст), иначе нейтральный блок. */
function FreeReceived({ token }: { token: Token }) {
  return (
    <Card style={{ gap: space[1] }}>
      <Text tone="inkFaint" variant="label">{t('sheet.wallet.free')}</Text>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
        {token.freeReceived ? <Glyph shape="triangle" tone="caution" /> : null}
        <Text style={{ flex: 1, fontFamily: font.semibold }} tone={token.freeReceived ? 'caution' : 'ink'}>{t(token.freeReceived ? 'wallet_xray.free.yes' : 'wallet_xray.free.no')}</Text>
      </View>
      <Text tone="inkMuted" variant="bodySm">{t('wallet_xray.free.window', { days: token.windowDays })}</Text>
      {token.freeTransfers.map((x) => (
        <Text key={x.txHash} tone="inkMuted" variant="bodySm">
          {t('wallet_xray.free.from', { from: ellipsify(x.from, 4), amount: formatNum(x.amount), at: new Date(x.at).toLocaleString() })}
        </Text>
      ))}
      <ComputedBySCRY />
    </Card>
  )
}

/** Post-Time Alignment §5.6: заголовок, время поста, продажи после него; «Продаёт сейчас» — danger с формой и текстом. */
function AlignmentBlock({ a }: { a: Alignment }) {
  return (
    <Card style={{ gap: space[1] }}>
      <Text tone="inkFaint" variant="label">{t('wallet_xray.align.post_time', { at: formatPostTime(a.postTs) })}</Text>
      <Text style={{ fontFamily: font.semibold }}>{t(a.headline)}</Text>
      <Text tone="inkMuted" variant="bodySm">{t('wallet_xray.align.sells', { n: a.sellsAfterPost, pct: a.sellsAfterPostPct })}</Text>
      {a.sellingNow ? (
        <View accessibilityLabel={t('wallet_xray.align.selling_now')} accessible style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
          <Glyph shape="square" tone="danger" />
          <Text tone="danger" variant="label">{t('wallet_xray.align.selling_now')}</Text>
        </View>
      ) : null}
      <ComputedBySCRY />
    </Card>
  )
}

/** Группа строк «символ — значение» (лучшие/худшие по PnL, токены без цены). */
function PnlGroup({ title, rows }: { title: string; rows: { key: string; label: string; value: string; danger?: boolean }[] }) {
  if (!rows.length) return null
  return (
    <View style={{ gap: space[1] }}>
      <Text variant="label">{title}</Text>
      <FactList>
        {rows.map((r) => <FactRow key={r.key} label={r.label} tone={r.danger ? 'danger' : 'ink'} value={r.value} />)}
      </FactList>
    </View>
  )
}

const pnlRows = (items: XrayWalletResponse['topWinners']) =>
  items.map((p) => ({ key: p.mint, label: p.symbol ?? ellipsify(p.mint, 4), value: formatUsd(p.realizedPnlUsd), danger: p.realizedPnlUsd < 0 }))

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
    <View style={{ gap: space[2] }}>
      <Text tone="inkFaint" variant="label">{t('wallet_xray.post_time.title')}</Text>
      {times.length ? <FilterChips label={t('wallet_xray.post_time.title')} onChange={onPick} options={times.map((ts) => ({ value: ts, label: formatPostTime(ts) }))} value={value ?? ''} /> : null}
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
        <TextInput
          accessibilityLabel={t('wallet_xray.post_time.input')}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={(x) => { setText(x); setBad(false) }}
          onSubmitEditing={apply}
          placeholder={t('wallet_xray.post_time.input')}
          placeholderTextColor={color.inkFaint}
          style={{ borderColor: color.lineStrong, borderRadius: radius.md, borderWidth: 1, color: color.ink, flex: 1, ...typography.bodySm, height: 44, paddingHorizontal: space[3] }}
          value={text}
        />
        <Button label={t('wallet_xray.post_time.apply')} onPress={apply} small variant="secondary" />
      </View>
      {bad ? <Text accessibilityLiveRegion="polite" tone="inkMuted" variant="bodySm">{t('wallet_xray.post_time.error')}</Text> : null}
    </View>
  )
}

/** Shiller X-Ray кошелька §5.6 (XRayWallet): PnL, «получил бесплатно», выравнивание по времени поста (подтверждает пользователь), мусорные активы. */
export function XrayWalletCard({ address, token, postTimes, onReady }: { address: string; token?: string; postTimes?: string[]; onReady?: () => void }) {
  // Время подтверждает пользователь: пока не выбрано, запрос идёт без postTs и alignment не строится (§5.6 п.5).
  const [picked, setPicked] = useState<string | undefined>()
  const [manual, setManual] = useState<string[]>([])
  const times = [...new Set([...(postTimes ?? []), ...manual])]
  const pick = (ts: string) => { setPicked(ts); setManual((m) => (m.includes(ts) ? m : [...m, ts])) }
  return (
    <WalletBody address={address} onPick={token ? pick : undefined} onReady={onReady} postTs={token ? picked : undefined} times={times} token={token} />
  )
}

/** keepPreviousData: при смене времени данные остаются на экране, поле ввода не перемонтируется. */
function WalletBody({ address, token, postTs, times, onPick, onReady }: { address: string; token?: string; postTs?: string; times: string[]; onPick?: (ts: string) => void; onReady?: () => void }) {
  const { data, isLoading, isPlaceholderData } = useXrayWallet(address, token, postTs)
  useEffect(() => { if (!isLoading) onReady?.() }, [isLoading, onReady])
  if (isLoading) return <ActivityIndicator />
  const picker = onPick ? <PostTimePicker onPick={onPick} times={times} value={postTs} /> : null
  if (!data) return <View style={{ gap: space[6] }}>{picker}<Text>{t('xray.error')}</Text></View>

  const view = walletView(data)
  return (
    <View style={{ gap: space[6] }}>
      <WalletHeader address={data.address} kind={view.kind} pnl={view.pnl?.usd ?? data.realizedPnlUsd} pnl30={!!view.pnl} />
      {view.verdict ? <WalletVerdict verdict={view.verdict} /> : null}
      <WalletBlocks view={view} />
      {data.recentTrades?.length ? <RecentTrades trades={data.recentTrades.map(walletTradeOf)} /> : null}
      {picker}
      {isPlaceholderData ? <ActivityIndicator color={color.inkMuted} /> : data.alignment ? <AlignmentBlock a={data.alignment} /> : null}
      {data.token ? <FreeReceived token={data.token} /> : null}
      {/* PnL — поля CoinGecko, без «Computed by SCRY»; доля прибыльных считается SCRY. */}
      {data.profitableShare !== null || data.unrealizedPnlUsd !== null ? (
        <View style={{ gap: space[1] }}>
          <FactList>
            <WalletRows data={data} only="win" />
            {data.unrealizedPnlUsd !== null ? <FactRow label={t('wallet_xray.unrealized')} tone={data.unrealizedPnlUsd < 0 ? 'danger' : 'ink'} value={formatUsd(data.unrealizedPnlUsd)} /> : null}
          </FactList>
          {data.profitableShare !== null ? <ComputedBySCRY /> : null}
        </View>
      ) : null}
      <PnlGroup rows={pnlRows(data.topWinners)} title={t('wallet_xray.winners')} />
      <PnlGroup rows={pnlRows(data.topLosers)} title={t('wallet_xray.losers')} />
      <PnlGroup rows={data.unpriced.map((u) => ({ key: u.mint, label: u.symbol ?? ellipsify(u.mint, 4), value: formatNum(u.amount) }))} title={t('wallet_xray.unpriced')} />
      <FactsSection facts={data.facts} />
      <View style={{ gap: space[1] }}>
        <SourceLines sources={data.sources} />
        <CoinGeckoAttribution variant="footer" />
      </View>
    </View>
  )
}
