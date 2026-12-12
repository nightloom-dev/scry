import type { XrayTickerResponse } from '@scry/shared'
import { useEffect } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'

import { ComputedBySCRY } from '@/lib/attribution'
import { ellipsify, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { TokenStatusBadge } from '@/lib/ui/badge'
import { Button } from '@/lib/ui/button'
import { Text } from '@/lib/ui/text'
import { color, font, space } from '@/lib/ui/tokens'
import { useXrayTicker } from '../data-access/use-xray-extra'
import { ageOf, sortClones } from '../util/xray-views'
import { SheetFooter } from './sheet-footer'
import { TokenAvatar } from './token-header'

type Candidate = XrayTickerResponse['clones'][number]

/** Строка кандидата (SheetTicker): аватар, $SYMBOL + статус, адрес; справа «Liq $… · возраст». Нажатие открывает токен. */
function Row({ c, onOpen }: { c: Candidate; onOpen: (mint: string) => void }) {
  const age = ageOf(c.ageHours)
  return (
    <Pressable accessibilityRole="button" onPress={() => onOpen(c.address)} style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], minHeight: 72, paddingVertical: space[3] }}>
      <TokenAvatar logoUrl={c.logoUrl} size={40} symbol={c.symbol ?? '?'} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: font.semibold }}>{`$${c.symbol ?? c.name ?? '?'}`}</Text>
          <TokenStatusBadge status={c.status} />
        </View>
        <Text numberOfLines={1} tone="inkMuted" variant="data">{ellipsify(c.address, 4)}</Text>
      </View>
      <View style={{ alignItems: 'flex-end', flexShrink: 0, maxWidth: 112 }}>
        <Text variant="data">{c.score}</Text>
        <Text numberOfLines={2} style={{ textAlign: 'right' }} tone="inkFaint" variant="label">
          {t('sheet.ticker.liq', { usd: formatUsd(c.reserveUsd, 0), age: age ? t(age.key, { n: age.n }) : '-' })}
        </Text>
      </View>
    </Pressable>
  )
}

/** Компактный X-Ray тикера в шторке (SheetTicker). Полный — `XrayTickerCard`. */
export function TickerSheet({ symbol, onOpenToken, onOpenRwa, onFull, onReady }: { symbol: string; onOpenToken: (mint: string) => void; onOpenRwa?: (symbol: string) => void; onFull?: () => void; onReady?: () => void }) {
  const { data, isLoading } = useXrayTicker(symbol)
  useEffect(() => { if (!isLoading) onReady?.() }, [isLoading, onReady])
  if (isLoading) return <ActivityIndicator />
  if (!data) return <Text>{t('xray.error')}</Text>
  const rows = [...(data.canonical ? [data.canonical] : []), ...sortClones(data.clones)]
  return (
    <View style={{ gap: space[4] }}>
      <View style={{ gap: space[2] }}>
        <Text tone="inkMuted" variant="label">{t('sheet.ticker.eyebrow', { symbol: data.symbol })}</Text>
        <Text variant="heading">{t('sheet.ticker.title', { count: data.count })}</Text>
        <Text tone="inkMuted" variant="bodySm">{t(data.note)}</Text>
        <ComputedBySCRY />
      </View>
      {data.ambiguous ? <Text accessibilityLabel={t('ticker.ambiguous')} tone="caution" variant="bodySm">{t('ticker.ambiguous')}</Text> : null}
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1 }}>
        {rows.map((c) => <Row c={c} key={c.address} onOpen={onOpenToken} />)}
      </View>
      {data.rwaId && onOpenRwa ? <Button label={t('ticker.open_rwa')} onPress={() => onOpenRwa(data.symbol)} variant="secondary" /> : null}
      <SheetFooter onFull={onFull} />
    </View>
  )
}
