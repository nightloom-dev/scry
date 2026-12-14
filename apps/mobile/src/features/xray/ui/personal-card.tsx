import type { XrayTokenResponse } from '@scry/shared'

import { formatNum, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Card } from '@/lib/ui/card'
import { Text } from '@/lib/ui/text'
import { font, space } from '@/lib/ui/tokens'

/** Personal context (TokenCard "You"): bg-100 card with a line border. The contract has no portfolio share, so we show the amount. */
export function PersonalCard({ p }: { p: NonNullable<XrayTokenResponse['personal']> }) {
  return (
    <Card testID="xray-personal">
      <Text tone="inkFaint" variant="label">{t('xray.personal.you')}</Text>
      <Text style={{ fontFamily: font.semibold, marginTop: space[1] }}>{t('xray.personal.title')}</Text>
      <Text tone="inkMuted" variant="bodySm">{t('xray.personal.holding', { amount: formatNum(p.holdingAmount) })}</Text>
      <Text tone="inkMuted" variant="bodySm">{t('xray.personal.avg_entry', { usd: formatUsd(p.avgEntryUsd) })}</Text>
      <Text tone="inkMuted" variant="bodySm">{t('xray.personal.pnl', { usd: formatUsd(p.pnlUsd) })}</Text>
      <Text tone="inkMuted" variant="bodySm">{t('xray.personal.portfolio', { usd: formatUsd(p.portfolioValueUsd) })}</Text>
    </Card>
  )
}
