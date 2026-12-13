import { useEffect } from 'react'
import { ActivityIndicator, View } from 'react-native'

import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { ellipsify, formatPct, formatPrice, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Glyph, TokenStatusBadge } from '@/lib/ui/badge'
import { Card } from '@/lib/ui/card'
import { PriceChart } from '@/lib/ui/price-chart'
import { Text } from '@/lib/ui/text'
import { font, space } from '@/lib/ui/tokens'
import { useXrayRwa } from '../data-access/use-xray-extra'
import { flowView } from '../util/live-stream'
import { premiumWarn, sortRwaTokens } from '../util/xray-views'
import { SourceLines } from './fact-groups'
import { LiveBlock } from './live-block'
import { TokenAvatar } from './token-header'

/** X-Ray RWA §5.8 (XRayRwa): шапка актива, «биржа закрыта», график, токены актива на Solana с премией к агрегированной цене. Вердикта/счёта и фактов обеспечения в контракте нет. */
export function XrayRwaCard({ query, onOpenToken, onReady }: { query: string; onOpenToken?: (mint: string) => void; onReady?: () => void }) {
  const { data, isLoading } = useXrayRwa(query)
  useEffect(() => { if (!isLoading) onReady?.() }, [isLoading, onReady])
  if (isLoading) return <ActivityIndicator />
  if (!data) return <Text>{t('xray.error')}</Text>

  return (
    <View style={{ gap: space[6] }}>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3] }}>
        <TokenAvatar logoUrl={null} symbol={data.asset.symbol} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
            <Text accessibilityRole="header" numberOfLines={1} style={{ flexShrink: 1 }} variant="heading">{`$${data.asset.symbol}`}</Text>
            <TokenStatusBadge status="RWA" />
          </View>
          <Text numberOfLines={1} tone="inkMuted" variant="data">{data.asset.name}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text variant="data">{formatPrice(data.aggregatedPriceUsd)}</Text>
          <Text tone="inkMuted" variant="label">{t('rwa.aggregated')}</Text>
        </View>
      </View>
      {data.marketClosed ? (
        <Card style={{ gap: space[1] }}>
          <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
            <Glyph shape="triangle" tone="caution" />
            <Text style={{ fontFamily: font.semibold }} tone="caution">{t('rwa.market_closed')}</Text>
          </View>
          <Text tone="inkMuted" variant="bodySm">{t('rwa.market_closed.hint')}</Text>
          <ComputedBySCRY />
        </Card>
      ) : null}
      <PriceChart chart={data.chart} label={t('rwa.chart')} />
      <View style={{ gap: space[2] }}>
        {sortRwaTokens(data.tokens).map((tk) => {
          const warn = premiumWarn(tk.premiumPct, data.marketClosed)
          return (
            <Card key={tk.mint} style={{ gap: space[1] }}>
              <Text style={{ fontFamily: font.semibold }}>{`${tk.symbol} · ${tk.issuer}`}</Text>
              <Text tone="inkMuted" variant="data">{`${ellipsify(tk.mint, 4)} · ${formatPrice(tk.priceUsd)}`}</Text>
              <Text tone="inkFaint" variant="label">{t('rwa.liquidity', { usd: formatUsd(tk.topPoolReserveUsd) })}</Text>
              <View style={{ alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
                {warn ? <Glyph shape="triangle" tone="caution" /> : null}
                <Text tone={warn ? 'caution' : 'inkMuted'} variant="bodySm">
                  {t('rwa.premium', { pct: tk.premiumPct === null ? '-' : formatPct(tk.premiumPct) })}{warn ? ` · ${t('rwa.premium.warn')}` : ''}
                </Text>
              </View>
              <ComputedBySCRY />
              {onOpenToken ? <Text accessibilityRole="link" onPress={() => onOpenToken(tk.mint)} style={{ textDecorationLine: 'underline' }}>{t('rwa.open_token')}</Text> : null}
            </Card>
          )
        })}
      </View>
      <LiveBlock view={flowView(null, data.liveFlow)} />
      <View style={{ gap: space[1] }}>
        <SourceLines sources={data.sources} />
        <CoinGeckoAttribution variant="footer" />
      </View>
    </View>
  )
}
