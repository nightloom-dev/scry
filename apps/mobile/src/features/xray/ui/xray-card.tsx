import { useEffect } from 'react'
import Ionicons from '@expo/vector-icons/Ionicons'
import type { XrayTokenResponse } from '@scry/shared'
import { useWallet } from '@/features/wallet/data-access/use-wallet'
import { Button } from 'heroui-native/button'
import { ActivityIndicator, Image, Text, View } from 'react-native'

import { useReceipts } from '@/features/receipt/data-access/use-receipts'
import { SaveReceiptButton } from '@/features/receipt/ui/save-receipt-button'
import { PinButton } from '@/features/bubble/ui/pin-button'
import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { formatPct, formatPrice, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'
import { useXrayTicker } from '../data-access/use-xray-extra'
import { useXrayToken } from '../data-access/use-xray-token'
import { originalFor } from '../util/xray-views'
import { useLiveStream } from '../data-access/use-live-stream'
import { FactGroups } from './fact-groups'
import { LiveBlock } from './live-block'
import { RadarBlock } from './radar-block'
import { SkrTip } from './skr-tip'
import { ShareCardButton } from './share-card'

function Personal({ p }: { p: NonNullable<XrayTokenResponse['personal']> }) {
  return (
    <View className="gap-1 rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900">
      <Text className="font-semibold text-foreground">{t('xray.personal.title')}</Text>
      <Text className="text-muted">{t('xray.personal.holding', { amount: p.holdingAmount })}</Text>
      <Text className="text-muted">{t('xray.personal.avg_entry', { usd: formatUsd(p.avgEntryUsd) })}</Text>
      <Text className="text-muted">{t('xray.personal.pnl', { usd: formatUsd(p.pnlUsd) })}</Text>
      <Text className="text-muted">{t('xray.personal.portfolio', { usd: formatUsd(p.portfolioValueUsd) })}</Text>
    </View>
  )
}

/** Карточка X-Ray токена §4.6: общая для маршрута xray/token/[mint] и шторки overlay. */
export function XrayTokenCard({ mint, armed = false, onArm, onOpenToken, onTrade, onReady }: { mint: string; armed?: boolean; onReady?: () => void; onArm?: () => void; onOpenToken?: (mint: string) => void; onTrade?: (guardSupported: boolean) => void }) {
  const wallet = useWallet().account?.address
  const { data, verdict, refined, refining, isLoading } = useXrayToken(mint, wallet)
  // §4.6 п.4: у клона ищем оригинал по тикеру; для остальных запрос не уходит.
  const isClone = verdict?.status === 'CLONE'
  const ticker = useXrayTicker(data?.token.symbol ?? '', isClone && !!data)
  const live = useLiveStream(data?.token.topPool?.address, mint)
  // Ссылка на квитанцию — из локального списка (MMKV): есть только после «Save receipt» (§4.11).
  const receiptUrl = useReceipts().data?.find((r) => r.verdictId === verdict?.id)?.url
  const original = isClone && ticker.data ? originalFor(ticker.data, mint) : null

  useEffect(() => { if (!isLoading) onReady?.() }, [isLoading, onReady])
  if (isLoading) return <ActivityIndicator />
  if (!data || !verdict) return <Text className="text-foreground">{t('xray.error')}</Text>

  const lv = LEVEL_VIEW[verdict.level]
  const { token } = data
  return (
    <View className="gap-6" onTouchStart={live.touch}>
      <View className={`gap-2 rounded-2xl p-4 ${lv.bgClass}`}>
        <View className="flex-row items-center gap-3">
          {token.logoUrl ? <Image accessibilityIgnoresInvertColors className="size-10 rounded-full" source={{ uri: token.logoUrl }} /> : null}
          <Text className="flex-1 text-lg font-bold text-foreground">{token.name} ({token.symbol})</Text>
        </View>
        <Text className="text-muted">
          {t(`xray.status.${verdict.status}`)} · {formatPrice(token.priceUsd)}
          {token.change24hPct !== null ? ` · ${formatPct(token.change24hPct)}` : ''}
        </Text>
        <View accessibilityLabel={t(lv.labelKey)} className="flex-row items-center gap-2">
          <Ionicons color={lv.color} name={lv.icon} size={28} />
          <Text className={`text-2xl font-extrabold ${lv.textClass}`}>{t(lv.labelKey)}</Text>
        </View>
        <Text className="text-foreground">{t(verdict.headline)}</Text>
        {verdict.partial && refining ? <Text className="text-xs text-muted">{t('xray.partial')}</Text> : null}
        {refined ? <Text className="text-xs text-muted">{t('xray.refined')}</Text> : null}
        <View className="flex-row flex-wrap gap-2">
          <ComputedBySCRY />
          <CoinGeckoAttribution variant="badge" />
        </View>
      </View>

      <LiveBlock state={live.state} />

      <FactGroups facts={verdict.facts} />

      {data.radar ? <RadarBlock mint={mint} radar={data.radar} /> : null}
      {data.radar ? <SkrTip radar={data.radar} /> : null}

      {data.personal ? <Personal p={data.personal} /> : null}

      <View className="gap-2">
        {original && onOpenToken ? (
          <Button onPress={() => onOpenToken(original)} variant="secondary"><Button.Label>{t('ticker.switch_original')}</Button.Label></Button>
        ) : null}
        {onArm && token.guardSupported && !armed ? <Button onPress={onArm} variant="secondary"><Button.Label>{t('guard.arm')}</Button.Label></Button> : null}
        <ShareCardButton receiptUrl={receiptUrl} symbol={token.symbol} verdict={verdict} />
        <PinButton level={verdict.level} mint={mint} symbol={token.symbol} />
        {onTrade ? <Button onPress={() => onTrade(token.guardSupported)}><Button.Label>{t('xray.action.buy_arm')}</Button.Label></Button> : null}
        <SaveReceiptButton key={verdict.id} verdictId={verdict.id} />
      </View>

      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
