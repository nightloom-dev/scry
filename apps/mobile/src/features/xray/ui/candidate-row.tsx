import type { XrayTickerResponse } from '@scry/shared'
import { Pressable, View } from 'react-native'

import { ellipsify, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { ScoreMark, TokenStatusBadge } from '@/lib/ui/badge'
import { Text } from '@/lib/ui/text'
import { cardStyle } from '@/lib/ui/card'
import { color, font, space } from '@/lib/ui/tokens'
import { ageOf } from '../util/xray-views'
import { TokenAvatar } from './token-header'

type Candidate = XrayTickerResponse['clones'][number]

/**
 * Ticker candidate: avatar, $SYMBOL + status, address; score and "Liq $… · age" on the right. Tap opens the token.
 * In the sheet (SheetTicker) it is a row with a top line; `card` is the full-screen card (XRayTicker).
 */
export function CandidateRow({ c, onOpen, card = false }: { c: Candidate; onOpen: (mint: string) => void; card?: boolean }) {
  const age = ageOf(c.ageHours)
  const box = card
    ? cardStyle
    : { borderTopColor: color.line, borderTopWidth: 1, justifyContent: 'center' as const, minHeight: 72, paddingVertical: space[3] }
  return (
    <Pressable accessibilityRole="button" onPress={() => onOpen(c.address)} style={box}>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3] }}>
        <TokenAvatar logoUrl={c.logoUrl} size={card ? 36 : 40} symbol={c.symbol ?? '?'} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
            <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: font.semibold }}>{`$${c.symbol ?? c.name ?? '?'}`}</Text>
            <TokenStatusBadge status={c.status} />
          </View>
          <Text numberOfLines={1} tone="inkMuted" variant="data">{ellipsify(c.address)}</Text>
        </View>
        <View style={{ alignItems: 'flex-end', flexShrink: 0, gap: space[1], maxWidth: 112 }}>
          {c.level ? <ScoreMark level={c.level} score={c.score} /> : <Text accessibilityLabel={t('sheet.score_of', { score: c.score })} variant="data">{`${c.score}/100`}</Text>}
          <Text numberOfLines={2} style={{ textAlign: 'right' }} tone="inkFaint" variant="label">
            {t('sheet.ticker.liq', { usd: formatUsd(c.reserveUsd, 0), age: age ? t(age.key, { n: age.n }) : '-' })}
          </Text>
        </View>
      </View>
      {card && c.note ? <Text style={{ marginTop: space[3] }} testID="candidate-note" tone="inkMuted" variant="bodySm">{t(c.note)}</Text> : null}
    </Pressable>
  )
}
