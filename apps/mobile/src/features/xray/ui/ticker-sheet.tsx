import { useEffect } from 'react'
import { ActivityIndicator, View } from 'react-native'

import { ComputedBySCRY } from '@/lib/attribution'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'
import { useXrayTicker } from '../data-access/use-xray-extra'
import { candidatesOf } from '../util/xray-views'
import { CandidateRow } from './candidate-row'
import { SheetFooter } from './sheet-footer'

/** Compact ticker X-Ray in the sheet (SheetTicker). The full one is `XrayTickerCard`. */
export function TickerSheet({ symbol, onOpenToken, onOpenRwa, onFull, onReady }: { symbol: string; onOpenToken: (mint: string) => void; onOpenRwa?: (symbol: string) => void; onFull?: () => void; onReady?: () => void }) {
  const { data, isLoading } = useXrayTicker(symbol)
  useEffect(() => { if (!isLoading) onReady?.() }, [isLoading, onReady])
  if (isLoading) return <ActivityIndicator />
  if (!data) return <Text>{t('xray.error')}</Text>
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
        {candidatesOf(data).map((c) => <CandidateRow c={c} key={c.address} onOpen={onOpenToken} />)}
      </View>
      {data.rwaId && onOpenRwa ? <Button label={t('ticker.open_rwa')} onPress={() => onOpenRwa(data.symbol)} variant="secondary" /> : null}
      <SheetFooter onFull={onFull} />
    </View>
  )
}
