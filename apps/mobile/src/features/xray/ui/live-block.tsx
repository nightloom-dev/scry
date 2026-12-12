import { View } from 'react-native'

import { ellipsify, formatUsd } from '@/lib/format'
import { shortAgo, t } from '@/lib/i18n'
import { Glyph } from '@/lib/ui/badge'
import { BlinkDot } from '@/lib/ui/motion'
import { Text } from '@/lib/ui/text'
import { color, font, radius, space } from '@/lib/ui/tokens'
import { type LiveState, type LiveTrade, isInsiderSelling, sharePct, tradeAgeSec } from '../util/live-stream'

const rowStyle = { alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], height: 44 } as const

function TradeRow({ trade }: { trade: LiveTrade }) {
  const age = shortAgo(tradeAgeSec(trade.at, Date.now()))
  const buy = trade.side === 'buy'
  const side = t(buy ? 'xray.live.side_buy' : 'xray.live.side_sell')
  if (isInsiderSelling(trade)) {
    return (
      <View style={{ alignItems: 'center', backgroundColor: color.cautionDim, borderRadius: radius.sm, flexDirection: 'row', gap: space[3], marginHorizontal: -space[3], minHeight: 60, paddingHorizontal: space[3], paddingVertical: space[2] }} testID="xray-live-insider">
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
            <Glyph shape="triangle" tone="caution" />
            <Text tone="caution" variant="label">{t('xray.live.insider_selling')}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: space[3] }}>
            <Text variant="data">{`${side} ${formatUsd(trade.usd)}`}</Text>
            <Text tone="inkMuted" variant="data">{ellipsify(trade.wallet, 4)}</Text>
          </View>
        </View>
        <Text tone="caution" variant="label">{age}</Text>
      </View>
    )
  }
  return (
    <View style={rowStyle}>
      <Text style={{ width: 36 }} tone={buy ? 'ink' : 'inkMuted'} variant="label">{side}</Text>
      <Text style={{ flex: 1 }} variant="data">{formatUsd(trade.usd)}</Text>
      <Text tone="inkMuted" variant="data">{ellipsify(trade.wallet, 4)}</Text>
      <Text style={{ textAlign: 'right', width: 40 }} tone="inkFaint" variant="label">{age}</Text>
    </View>
  )
}

/** Живой поток (TokenCard): «Live flow» + мигающий квадрат, полоса покупатели/продавцы m5, лента сделок; пока нет ни статистики, ни сделок — пусто. */
export function LiveBlock({ state }: { state: LiveState }) {
  const { stats, trades } = state
  if (state.closed || (!stats && !trades.length)) return null
  const pct = sharePct(stats)
  return (
    <View testID="xray-live">
      <View style={{ alignItems: 'center', flexDirection: 'row', height: 16, justifyContent: 'space-between' }}>
        <Text tone="inkFaint" variant="label">{t('xray.live.flow')}</Text>
        <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
          <BlinkDot />
          <Text tone="inkMuted" variant="label">{t('xray.live.live')}</Text>
        </View>
      </View>
      {stats ? (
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
        {trades.map((tr) => <TradeRow key={tr.tx} trade={tr} />)}
      </View>
    </View>
  )
}
