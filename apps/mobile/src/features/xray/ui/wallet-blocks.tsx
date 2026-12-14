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

/** Wallet verdict (SheetWallet, SheetShiller, XRayWallet): shared score block (level, "81 / 100 · Computed by SCRY") and phrase. */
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
 * ADR-0024 field blocks, only for fields that arrived. `chart` is the sheet: PnL · 30d chart with the amount instead of % change;
 * otherwise (full X-Ray, Track record) a "Realised PnL · 30d" row.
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
              {/* Track record (XRayWallet): Win rate first, then Realised PnL. */}
              {!chart && pnl && l.key === 'win' ? pnlRow : null}
            </Fragment>
          ))}
        </FactList>
      ) : null}
    </>
  )
}
