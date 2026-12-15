import { View } from 'react-native'

import { ellipsify, formatNum, formatUsd } from '@/lib/format'
import { shortAgo, t } from '@/lib/i18n'
import { Glyph } from '@/lib/ui/badge'
import { BlinkDot } from '@/lib/ui/motion'
import { Text } from '@/lib/ui/text'
import { color, font, radius, space } from '@/lib/ui/tokens'
import { type FlowTrade, type FlowView, isInsiderSelling, tradeAgeSec } from '../util/live-stream'

const rowStyle = { alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], height: 44 } as const

/** Trade feed row; the amount is in SOL when known, otherwise USD. */
export function TradeRow({ trade }: { trade: FlowTrade }) {
  const age = shortAgo(tradeAgeSec(trade.at, Date.now()))
  const buy = trade.side === 'buy'
  const side = t(buy ? 'xray.live.side_buy' : 'xray.live.side_sell')
  const amount = trade.sol != null ? `${formatNum(trade.sol)} SOL` : formatUsd(trade.usd)
  if (isInsiderSelling(trade)) {
    return (
      <View style={{ alignItems: 'center', backgroundColor: color.cautionDim, borderRadius: radius.sm, flexDirection: 'row', gap: space[3], marginHorizontal: -space[3], minHeight: 60, paddingHorizontal: space[3], paddingVertical: space[2] }} testID="xray-live-insider">
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
            <Glyph shape="triangle" tone="caution" />
            <Text tone="caution" variant="label">{t('xray.live.insider_selling')}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: space[3] }}>
            <Text variant="data">{`${side} ${amount}`}</Text>
            <Text tone="inkMuted" variant="data">{trade.label ?? ellipsify(trade.wallet)}</Text>
          </View>
        </View>
        <Text tone="caution" variant="label">{age}</Text>
      </View>
    )
  }
  return (
    <View style={rowStyle}>
      <Text style={{ width: 36 }} tone={buy ? 'ink' : 'inkMuted'} variant="label">{side}</Text>
      <Text style={{ flex: 1 }} variant="data">{amount}</Text>
      <Text tone="inkMuted" variant="data">{trade.label ?? ellipsify(trade.wallet)}</Text>
      <Text style={{ textAlign: 'right', width: 40 }} tone="inkFaint" variant="label">{age}</Text>
    </View>
  )
}

/** "Live flow" (TokenCard, XRayRwa): buyers/sellers bar and trade feed; the blinking "Live" marker shows only for a live stream. */
export function LiveBlock({ view }: { view: FlowView | null }) {
  if (!view) return null
  const { pct, trades } = view
  return (
    <View testID="xray-live">
      <View style={{ alignItems: 'center', flexDirection: 'row', height: 16, justifyContent: 'space-between' }}>
        <Text tone="inkFaint" variant="label">{t('xray.live.flow')}</Text>
        {view.live ? (
          <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
            <BlinkDot />
            <Text tone="inkMuted" variant="label">{t('xray.live.live')}</Text>
          </View>
        ) : null}
      </View>
      {pct ? (
        <>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row', gap: 2, height: 8, marginTop: space[3] }}>
        <View style={{ backgroundColor: color.ink, width: `${pct.buy}%` }} />
        <View style={{ backgroundColor: color.lineStrong, flex: 1 }} />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: space[2] }}>
        <Text style={{ fontFamily: font.medium }} variant="bodySm">{t('xray.live.buying_pct', { pct: pct.buy })}</Text>
        <Text style={{ fontFamily: font.medium }} tone="inkMuted" variant="bodySm">{t('xray.live.selling_pct', { pct: pct.sell })}</Text>
      </View>
        </>
      ) : null}
      <View style={{ borderBottomColor: color.line, borderBottomWidth: trades.length ? 1 : 0, marginTop: space[2] }}>
        {trades.map((tr) => <TradeRow key={tr.key} trade={tr} />)}
      </View>
    </View>
  )
}

/** Wallet "Recent trades" (XRayWallet): the same trade feed, without the Live marker. */
export function RecentTrades({ trades }: { trades: FlowTrade[] }) {
  if (!trades.length) return null
  return (
    <View testID="xray-recent-trades">
      <Text tone="inkFaint" variant="label">{t('xray.recent_trades')}</Text>
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[2] }}>
        {trades.map((tr) => <TradeRow key={tr.key} trade={tr} />)}
      </View>
    </View>
  )
}
