import { useEffect } from 'react'
import { ActivityIndicator, View } from 'react-native'

import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Text } from '@/lib/ui/text'
import { space } from '@/lib/ui/tokens'
import { useXrayTicker } from '../data-access/use-xray-extra'
import { candidatesOf, originalOf } from '../util/xray-views'
import { CandidateRow } from './candidate-row'

/** Ticker X-Ray (XRayTicker): label, title, the original and clones as cards; "Switch to original" is pinned to the bottom. */
export function XrayTickerCard({ symbol, onOpenToken, onOpenRwa, onReady }: {
  symbol: string
  onOpenToken: (mint: string) => void
  /** Receives the asset ticker: the RWA screen is looked up by symbol. */
  onOpenRwa?: (symbol: string) => void
  /** Data is ready (or failed). */
  onReady?: () => void
}) {
  const { data, isLoading } = useXrayTicker(symbol)
  useEffect(() => { if (!isLoading) onReady?.() }, [isLoading, onReady])
  if (isLoading) return <ActivityIndicator />
  if (!data) return <Text>{t('xray.error')}</Text>

  const original = originalOf(data)
  return (
    <View style={{ flexGrow: 1, gap: space[4] }}>
      <View>
        <Text tone="inkMuted" variant="label">{t('sheet.ticker.eyebrow', { symbol: data.symbol })}</Text>
        <Text accessibilityRole="header" style={{ marginTop: space[1] }} variant="title">{t('sheet.ticker.title', { count: data.count })}</Text>
        <Text style={{ marginTop: space[3] }} tone="inkMuted" variant="bodySm">{t(data.note)}</Text>
      </View>
      {data.ambiguous ? <Text accessibilityLabel={t('ticker.ambiguous')} tone="caution" variant="bodySm">{t('ticker.ambiguous')}</Text> : null}
      <View style={{ gap: space[2], marginTop: space[1] }}>
        {candidatesOf(data).map((c) => <CandidateRow card c={c} key={c.address} onOpen={onOpenToken} />)}
      </View>
      {data.rwaId && onOpenRwa ? <Button label={t('ticker.open_rwa')} onPress={() => onOpenRwa(data.symbol)} variant="secondary" /> : null}
      <View style={{ gap: space[2] }}>
        <ComputedBySCRY />
        <Text tone="inkFaint" variant="label">{t('xray.source.line', { endpoint: t('ticker.source'), at: data.dataAsOf })}</Text>
        <CoinGeckoAttribution variant="footer" />
      </View>
      {original ? <View style={{ marginTop: 'auto' }}><Button label={t('ticker.switch_original')} onPress={() => onOpenToken(original)} /></View> : null}
    </View>
  )
}
