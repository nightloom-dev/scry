import { useEffect } from 'react'
import { ActivityIndicator, View } from 'react-native'

import { ComputedBySCRY } from '@/lib/attribution'
import { t } from '@/lib/i18n'
import { factTone } from '@/lib/ui/controls-logic'
import { FactList, FactRow } from '@/lib/ui/fact-row'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'
import { useXrayWallet } from '../data-access/use-xray-extra'
import { topFacts } from '../util/xray-card'
import { sourceText } from './fact-groups'
import { SheetFooter } from './sheet-footer'
import { WalletHeader, WalletRows } from './wallet-parts'

/**
 * Компактный X-Ray кошелька в шторке (SheetWallet, SheetShiller). В контракте нет вердикта/счёта и «типа» кошелька (TRADER/SHILLER),
 * графика PnL и окна 30D: показываем реализованный PnL, строки из полей контракта и главные факты.
 * Выбор времени поста (§5.6 п.5) — в полной карточке: шторка открывает её сразу, если есть кандидаты времени (см. overlay-root).
 */
export function WalletSheet({ address, token, onFull, onReady }: { address: string; token?: string; onFull?: () => void; onReady?: () => void }) {
  const { data, isLoading } = useXrayWallet(address, token)
  useEffect(() => { if (!isLoading) onReady?.() }, [isLoading, onReady])
  if (isLoading) return <ActivityIndicator />
  if (!data) return <Text>{t('xray.error')}</Text>
  return (
    <View style={{ gap: space[4] }}>
      <WalletHeader address={data.address} pnl={data.realizedPnlUsd} />
      <View style={{ backgroundColor: color.line, height: 1, marginHorizontal: -space[6] }} />
      <FactList>
        <WalletRows data={data} />
        {topFacts(data.facts, 2).map((f) => <FactRow key={f.rule} label={t(f.title)} source={sourceText(f.sources)} tone={factTone(f.severity)} />)}
      </FactList>
      <ComputedBySCRY />
      <SheetFooter onFull={onFull} />
    </View>
  )
}
