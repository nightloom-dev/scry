import { useEffect } from 'react'
import { ActivityIndicator, View } from 'react-native'

import { useRecordScan } from '@/lib/recent-scans'
import { useReceipts } from '@/features/receipt/data-access/use-receipts'
import { useWallet } from '@/features/wallet/data-access/use-wallet'
import { CoinGeckoAttribution } from '@/lib/attribution'
import { formatNum, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { PriceChart } from '@/lib/ui/price-chart'
import { FactList, FactRow } from '@/lib/ui/fact-row'
import { factTone } from '@/lib/ui/controls-logic'
import { Smooth } from '@/lib/ui/motion'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'
import { useLiveStream } from '../data-access/use-live-stream'
import { useXrayTicker } from '../data-access/use-xray-extra'
import { useXrayToken } from '../data-access/use-xray-token'
import { price1hOf } from '@/lib/chart'
import { flowView } from '../util/live-stream'
import { isProvisional } from '../util/xray-card'
import { holdView, sheetFacts } from '../util/sheet-rows'
import { originalFor } from '../util/xray-views'
import { sourceText } from './fact-groups'
import { FactsSection } from './facts-section'
import { LiveBlock } from './live-block'
import { PersonalCard } from './personal-card'
import { RadarBlock } from './radar-block'
import { ScoreBlock } from './score-block'
import { SkrTip } from './skr-tip'
import { TokenActions } from './token-actions'
import { TokenHeader } from './token-header'

/** X-Ray card for a token, shared by the xray/token/[mint] route and the overlay sheet. `compact` is the sheet layout (SheetClean/Caution): header, verdict, two fact rows, holdings, actions. */
export function XrayTokenCard({ mint, armed = false, compact = false, onFull, onClose, onArm, onOpenToken, onTrade, onReady }: { onClose?: () => void; mint: string; armed?: boolean; compact?: boolean; onFull?: () => void; onReady?: () => void; onArm?: () => void; onOpenToken?: (mint: string) => void; onTrade?: (arm: boolean) => void }) {
  const wallet = useWallet().account?.address
  const { data, verdict, refined, refining, isLoading } = useXrayToken(mint, wallet)
  // Label for recent scans: symbol and name are known only after the load.
  useRecordScan(data ? { kind: 'token', id: mint, symbol: data.token.symbol, name: data.token.name } : null)
  // For a clone, look up the original by ticker; other tokens send no request.
  const isClone = verdict?.status === 'CLONE'
  const ticker = useXrayTicker(data?.token.symbol ?? '', isClone && !!data)
  const live = useLiveStream(compact ? undefined : data?.token.topPool?.address, mint)
  // The receipt link comes from the local list (MMKV) and exists only after "Save receipt".
  const receiptUrl = useReceipts().data?.find((r) => r.verdictId === verdict?.id)?.url
  const original = isClone && ticker.data ? originalFor(ticker.data, mint) : null

  useEffect(() => { if (!isLoading) onReady?.() }, [isLoading, onReady])
  if (isLoading) return <ActivityIndicator />
  if (!data || !verdict) return <Text>{t('xray.error')}</Text>

  const { token } = data
  const flow = flowView(live.state, data.liveFlow)
  const price1h = price1hOf(token.price1h)
  const chart = price1h ? <Smooth fade><PriceChart chart={price1h} height={64} label={t('xray.price1h')} /></Smooth> : null
  if (compact) {
    const hold = holdView(data.personal, token.priceUsd)
    const rows = sheetFacts(verdict.facts, verdict)
    return (
      <View key="compact" style={{ gap: space[4] }}>
        <TokenHeader status={verdict.status} token={token} />
        <View style={{ backgroundColor: color.line, height: 1, marginHorizontal: -space[6] }} />
        <ScoreBlock phase={{ refined, refining }} verdict={verdict} />
        <Smooth fade key={verdict.headline.key}><Text variant="heading">{t(verdict.headline)}</Text></Smooth>
        {chart}
        {rows.length || hold ? (
          <Smooth>
            <FactList>
              {rows.map((f) => <Smooth fade key={f.rule}><FactRow label={t(f.title)} source={sourceText(f.sources)} severity={f.severity} tone={factTone(f.severity)} /></Smooth>)}
              {hold ? <Smooth fade><FactRow indent label={t('overlay.sk.hold')} tone="ink" value={`${[formatNum(hold.amount), token.symbol].filter(Boolean).join(' ')}${hold.usd === null ? '' : ` · ${formatUsd(hold.usd)}`}`} /></Smooth> : null}
            </FactList>
          </Smooth>
        ) : null}
        <TokenActions key={verdict.id} armed={armed} provisional={isProvisional({ refined, refining })} compact mint={mint} onArm={onArm} onClose={onClose} onFull={onFull} onOpenToken={onOpenToken} onTrade={onTrade} original={original} receiptUrl={receiptUrl} token={token} verdict={verdict} />
        <Smooth><CoinGeckoAttribution variant="footer" /></Smooth>
      </View>
    )
  }
  return (
    <View key="full" onTouchStart={live.touch} style={{ gap: space[6] }}>
      <TokenHeader status={verdict.status} token={token} />
      <Smooth style={{ gap: space[4] }}>
        <ScoreBlock phase={{ refined, refining }} verdict={verdict} />
        <Smooth fade key={verdict.headline.key}><Text variant="heading">{t(verdict.headline)}</Text></Smooth>
      </Smooth>
      {chart}
      <Smooth><FactsSection facts={verdict.facts} /></Smooth>
      {data.personal ? <Smooth fade><PersonalCard p={data.personal} /></Smooth> : null}
      {flow ? <Smooth><LiveBlock view={flow} /></Smooth> : null}
      {data.radar ? <Smooth fade><RadarBlock mint={mint} radar={data.radar} /></Smooth> : null}
      {data.radar ? <SkrTip radar={data.radar} /> : null}
      <Smooth><CoinGeckoAttribution variant="footer" /></Smooth>
      <TokenActions key={verdict.id} armed={armed} provisional={isProvisional({ refined, refining })} mint={mint} onClose={onClose} onArm={onArm} onOpenToken={onOpenToken} onTrade={onTrade} original={original} receiptUrl={receiptUrl} token={token} verdict={verdict} />
    </View>
  )
}
