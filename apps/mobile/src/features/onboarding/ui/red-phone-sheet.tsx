import { useState } from 'react'
import { View } from 'react-native'

import type { PermissionMap } from '@/features/onboarding/data-access/use-permissions'
import { redPhoneMissing, RED_PHONE_KINDS } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Icon } from '@/lib/ui/icons'
import { Text } from '@/lib/ui/text'
import { color, radius, space } from '@/lib/ui/tokens'
import type { PermissionKind } from '../../../../modules/scry-native'

/**
 * Лист A-100: «Red Phone needs N permissions…» — строка с объяснением и Allow на каждое право; «Continue» выполняет действие и так.
 * `after` — лист открыт после действия (покупка+взвод, экран судьи): «Done»/«Not now» вместо «Continue»/«Cancel», чтобы не читалось как отмена.
 * Уведомления — первой строкой, только если они выключены на момент открытия (без них не придёт ничего).
 */
export function RedPhoneSheet({ status, request, onProceed, onClose, after = false }: { after?: boolean; status: PermissionMap | null; request: (k: PermissionKind) => Promise<void>; onProceed: () => void; onClose: () => void }) {
  const [withNotif] = useState(() => status?.notifications === 'denied')
  const kinds: PermissionKind[] = withNotif ? ['notifications', ...RED_PHONE_KINDS] : [...RED_PHONE_KINDS]
  const missing = redPhoneMissing(status)
  return (
    <View style={{ backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, gap: space[3], padding: space[4] }} testID="red-phone-sheet">
      <Text accessibilityLiveRegion="polite" accessibilityRole="header" variant="heading">{t('redphone.sheet.title', { n: kinds.length })}</Text>
      <Text tone="inkMuted" variant="bodySm">{t(withNotif ? 'redphone.sheet.desc_notif' : 'redphone.sheet.desc')}</Text>
      {kinds.map((kind) => (
        <View key={kind} style={{ borderTopColor: color.line, borderTopWidth: 1, gap: space[2], paddingTop: space[3] }}>
          <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
            {missing.includes(kind) ? null : <Icon name="check" size={16} />}
            <Text style={{ flex: 1 }} variant="body">{t(`permissions.${kind}.title`)}</Text>
          </View>
          <Text tone="inkMuted" variant="bodySm">{t(`permissions.${kind}.desc`)}</Text>
          {missing.includes(kind) ? (
            <Button accessibilityLabel={t('redphone.sheet.allow_a11y', { name: t(`permissions.${kind}.title`) })} label={t('onboarding.perm.allow')} onPress={() => void request(kind)} small testID={`redphone-${kind}-grant`} variant="secondary" />
          ) : null}
        </View>
      ))}
      <Button label={t(after ? 'redphone.sheet.done' : missing.length ? 'redphone.sheet.continue_anyway' : 'redphone.sheet.continue')} onPress={onProceed} testID="red-phone-sheet-continue" />
      <Button label={t(after ? 'redphone.sheet.not_now' : 'redphone.sheet.cancel')} onPress={onClose} testID="red-phone-sheet-cancel" variant="text" />
    </View>
  )
}
