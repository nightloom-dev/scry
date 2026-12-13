import { Fragment } from 'react'
import { View } from 'react-native'

import { formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { FactList, FactRow } from '@/lib/ui/fact-row'
import { PriceChart } from '@/lib/ui/price-chart'
import { Text } from '@/lib/ui/text'
import { space } from '@/lib/ui/tokens'
import type { WalletView } from '../util/wallet-view'
import { ScoreBlock } from './score-block'

/** Вердикт кошелька (SheetWallet, SheetShiller, XRayWallet): общий блок счёта (уровень, «81 / 100 · Computed by SCRY») и фраза. */
export function WalletVerdict({ verdict }: { verdict: NonNullable<WalletView['verdict']> }) {
  return (
    <View style={{ gap: space[2] }}>
      <ScoreBlock verdict={verdict} />
      <Text>{t(verdict.headline)}</Text>
    </View>
  )
}

const signedUsd = (n: number) => `${n > 0 ? '+' : ''}${formatUsd(n)}`

/**
 * Блоки полей ADR-0024, только из пришедших. `chart` — шторка: график PnL · 30d с суммой вместо % изменения;
 * иначе (полный X-Ray, Track record) — строка «Realised PnL · 30d».
 */
export function WalletBlocks({ view, chart = false }: { view: WalletView; chart?: boolean }) {
  const pnl = view.pnl
  const tone = pnl && pnl.usd < 0 ? 'danger' : 'ink'
  const pnlRow = pnl ? <FactRow label={t('wallet_xray.extra.pnl_row')} tone={tone} value={signedUsd(pnl.usd)} /> : null
  return (
    <>
      {chart && pnl?.series.length ? <PriceChart chart={pnl.series} label={t('wallet_xray.extra.pnl_period')} value={signedUsd(pnl.usd)} valueTone={tone} /> : null}
      {view.lines.length || (!chart && pnl) ? (
        <FactList>
          {!chart && pnl && view.lines[0]?.key !== 'win' ? pnlRow : null}
          {view.lines.map((l) => (
            <Fragment key={l.key}>
              <FactRow label={t(l.label)} tone={l.tone} value={typeof l.value === 'string' ? l.value : t(l.value)} />
              {/* Track record (XRayWallet): сначала Win rate, затем Realised PnL. */}
              {!chart && pnl && l.key === 'win' ? pnlRow : null}
            </Fragment>
          ))}
        </FactList>
      ) : null}
    </>
  )
}
