import type { XrayWalletResponse } from '@scry/shared'
import { View } from 'react-native'

import { ellipsify, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { FactRow } from '@/lib/ui/fact-row'
import { Text } from '@/lib/ui/text'
import { space } from '@/lib/ui/tokens'
import { type WalletRow, walletRows } from '../util/sheet-rows'
import type { WalletView } from '../util/wallet-view'
import { TokenAvatar } from './token-header'

/** Шапка кошелька (SheetWallet, XRayWallet): аватар «W», заголовок, адрес; справа реализованный PnL. */
export function WalletHeader({ address, pnl, kind, pnl30 = false }: { address: string; pnl: number | null; kind?: WalletView['kind']; pnl30?: boolean }) {
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3] }}>
      <TokenAvatar logoUrl={null} symbol="W" />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} variant="heading">{t(kind === 'TRADER' ? 'wallet_xray.extra.trader_wallet' : kind === 'SHILLER' ? 'wallet_xray.extra.shiller_wallet' : 'sheet.wallet.title')}</Text>
        <Text numberOfLines={1} tone="inkMuted" variant="data">{ellipsify(address, 4)}</Text>
      </View>
      {pnl !== null ? (
        <View style={{ alignItems: 'flex-end' }}>
          <Text tone={pnl < 0 ? 'danger' : 'ink'} variant="data">{`${pnl > 0 ? '+' : ''}${formatUsd(pnl)}`}</Text>
          <Text tone="inkMuted" variant="label">{t(pnl30 ? 'wallet_xray.extra.pnl_period' : 'sheet.wallet.pnl')}</Text>
        </View>
      ) : null}
    </View>
  )
}

const rowText = (r: WalletRow): { label: string; value: string } => {
  switch (r.key) {
    case 'win': return { label: t('sheet.wallet.win'), value: t('sheet.wallet.win_value', { pct: r.pct ?? 0 }) }
    case 'free': return { label: t('sheet.wallet.free'), value: t(r.tone === 'caution' ? 'sheet.wallet.free_yes' : 'sheet.wallet.free_no') }
  }
}

/** Строки из полей контракта: доля прибыльных и «получил бесплатно» (`only` — какие ключи показать). */
export function WalletRows({ data, only }: { data: Pick<XrayWalletResponse, 'profitableShare' | 'token'>; only?: WalletRow['key'] }) {
  return walletRows(data).filter((r) => !only || r.key === only).map((r) => {
    const { label, value } = rowText(r)
    return <FactRow key={r.key} label={label} tone={r.tone} value={value} />
  })
}
