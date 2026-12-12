import { useEffect } from 'react'
import { ActivityIndicator, View } from 'react-native'

import { ComputedBySCRY } from '@/lib/attribution'
import { ellipsify, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { factTone } from '@/lib/ui/controls-logic'
import { FactList, FactRow } from '@/lib/ui/fact-row'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'
import { useXrayWallet } from '../data-access/use-xray-extra'
import { type WalletRow, walletRows } from '../util/sheet-rows'
import { topFacts } from '../util/xray-card'
import { sourceText } from './fact-groups'
import { SheetFooter } from './sheet-footer'
import { TokenAvatar } from './token-header'

const rowText = (r: WalletRow): { label: string; value: string } => {
  switch (r.key) {
    case 'win': return { label: t('sheet.wallet.win'), value: t('sheet.wallet.win_value', { pct: r.pct ?? 0 }) }
    case 'free': return { label: t('sheet.wallet.free'), value: t(r.tone === 'caution' ? 'sheet.wallet.free_yes' : 'sheet.wallet.free_no') }
    case 'sells': return { label: t('sheet.wallet.sells'), value: t('sheet.wallet.sells_value', { n: r.n ?? 0, pct: r.pct ?? 0 }) }
    case 'now': return { label: t('sheet.wallet.now'), value: '' }
  }
}

/**
 * Компактный X-Ray кошелька в шторке (SheetWallet, SheetShiller). В контракте нет вердикта/счёта и «типа» кошелька (TRADER/SHILLER),
 * графика PnL и «выкупа 30D»: показываем PnL, заголовок выравнивания, строки из полей контракта и главные факты.
 * Выбор времени поста (§5.6 п.5) — в полной карточке: шторка открывает её сразу, если есть кандидаты времени (см. overlay-root).
 */
export function WalletSheet({ address, token, onFull, onReady }: { address: string; token?: string; onFull?: () => void; onReady?: () => void }) {
  const { data, isLoading } = useXrayWallet(address, token)
  useEffect(() => { if (!isLoading) onReady?.() }, [isLoading, onReady])
  if (isLoading) return <ActivityIndicator />
  if (!data) return <Text>{t('xray.error')}</Text>
  const pnl = data.realizedPnlUsd
  return (
    <View style={{ gap: space[4] }}>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3] }}>
        <TokenAvatar logoUrl={null} symbol="W" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} variant="heading">{t('sheet.wallet.title')}</Text>
          <Text numberOfLines={1} tone="inkMuted" variant="data">{ellipsify(data.address, 4)}</Text>
        </View>
        {pnl !== null ? (
          <View style={{ alignItems: 'flex-end' }}>
            <Text tone={pnl < 0 ? 'danger' : 'ink'} variant="data">{formatUsd(pnl)}</Text>
            <Text tone="inkMuted" variant="label">{t('sheet.wallet.pnl')}</Text>
          </View>
        ) : null}
      </View>
      <View style={{ backgroundColor: color.line, height: 1, marginHorizontal: -space[6] }} />
      {data.alignment ? <Text variant="heading">{t(data.alignment.headline)}</Text> : null}
      <FactList>
        {walletRows(data).map((r) => {
          const { label, value } = rowText(r)
          return <FactRow key={r.key} label={label} tone={r.tone} value={r.key === 'now' ? undefined : value} />
        })}
        {topFacts(data.facts, 2).map((f) => <FactRow key={f.rule} label={t(f.title)} source={sourceText(f.sources)} tone={factTone(f.severity)} />)}
      </FactList>
      <ComputedBySCRY />
      <SheetFooter onFull={onFull} />
    </View>
  )
}
