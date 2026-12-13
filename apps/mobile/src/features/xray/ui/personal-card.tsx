import type { XrayTokenResponse } from '@scry/shared'

import { formatNum, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Card } from '@/lib/ui/card'
import { Text } from '@/lib/ui/text'
import { font, space } from '@/lib/ui/tokens'

/** Личный контекст §4.6 п.3 (TokenCard «You»): карточка bg-100 с рамкой line. Доли портфеля в контракте нет — показываем сумму. */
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
