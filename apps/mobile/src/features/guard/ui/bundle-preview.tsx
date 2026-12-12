import type { ArmRequest } from '@scry/shared'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'

import { formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { floorView } from '../../trade/util/trade'
import type { Prepared } from '../data-access/use-guards'

/** §4.7: до подписи показываем список транзакций (и ожидаемую выручку при выходе); подписывается именно этот bundle. */
export function BundlePreview({ p, armParams, busy, onConfirm, onBack }: { p: Prepared; armParams?: ArmRequest; busy: boolean; onConfirm: () => void; onBack: () => void }) {
  return (
    <View className="gap-2 rounded-2xl bg-neutral-100 p-4 dark:bg-neutral-900">
      <Text className="text-muted">{t('guard.tx_list')}</Text>
      {p.bundle.transactions.map((x, i) => <Text className="text-foreground" key={`${x.purpose}${i}`}>{`${i + 1}. ${t(x.description)}`}</Text>)}
      {p.kind === 'arm' && armParams ? <Text className="font-semibold text-foreground">{t('guard.params', { pct: floorView(armParams.floorPct, p.floorPct).pct ?? '—', b: t(armParams.stageB ? 'guard.on' : 'guard.off'), sens: t(`guard.sensitivity.${armParams.sensitivity}`) })}</Text> : null}
      {p.kind === 'exit' && p.expectedOutUsd != null ? <Text className="font-semibold text-foreground">{t('guard.expected_out', { usd: formatUsd(p.expectedOutUsd) })}</Text> : null}
      <Pressable accessibilityLabel={t('guard.review_sign')} accessibilityRole="button" accessibilityState={{ disabled: busy }} className={`items-center rounded-2xl p-4 ${busy ? 'bg-neutral-300 dark:bg-neutral-700' : 'bg-green-700'}`} disabled={busy} onPress={onConfirm}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text className="text-base font-bold text-white">{t('guard.review_sign')}</Text>}
      </Pressable>
      <Pressable accessibilityRole="button" className="items-center p-2" disabled={busy} onPress={onBack}>
        <Text className="text-muted">{t('guard.review_back')}</Text>
      </Pressable>
    </View>
  )
}
