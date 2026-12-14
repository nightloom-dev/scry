import type { ArmRequest } from '@scry/shared'
import { View } from 'react-native'

import { formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Text } from '@/lib/ui/text'
import { color, radius, space } from '@/lib/ui/tokens'
import { floorView } from '../../trade/util/trade'
import type { Prepared } from '../data-access/use-guards'

/** §4.7: до подписи показываем список транзакций (и ожидаемую выручку при выходе); подписывается именно этот bundle. */
export function BundlePreview({ p, armParams, busy, onConfirm, onBack }: { p: Prepared; armParams?: ArmRequest; busy: boolean; onConfirm: () => void; onBack: () => void }) {
  return (
    <View accessibilityLiveRegion="polite" style={{ backgroundColor: color.bg000, borderColor: color.line, borderRadius: radius.sm, borderWidth: 1, gap: space[2], padding: space[3] }}>
      <Text tone="inkFaint" variant="label">{t('guard.tx_list')}</Text>
      {p.bundle.transactions.map((x, i) => <Text key={`${x.purpose}${i}`} variant="bodySm">{`${i + 1}. ${t(x.description.key === 'tx.exit' && x.description.params?.symbol ? { ...x.description, key: 'tx.exit_symbol' } : x.description)}`}</Text>)}
      {p.kind === 'arm' && armParams ? <Text variant="data">{t('guard.params', { pct: floorView(armParams.floorPct, p.floorPct).pct ?? '—', b: t(armParams.stageB ? 'guard.on' : 'guard.off'), sens: t(`guard.sensitivity.${armParams.sensitivity}`) })}</Text> : null}
      {p.kind === 'cancel' ? <Text tone="inkMuted" variant="bodySm">{t('guard.cancel_hint')}</Text> : null}
      {p.kind === 'exit' && p.expectedOutUsd != null ? <Text variant="data">{t('guard.expected_out', { usd: formatUsd(p.expectedOutUsd) })}</Text> : null}
      <Button accessibilityLabel={t('guard.review_sign')} disabled={busy} label={t('guard.review_sign')} onPress={onConfirm} />
      <Button disabled={busy} label={t('guard.review_back')} onPress={onBack} variant="text" />
    </View>
  )
}
