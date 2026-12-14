import { View } from 'react-native'

import { redPhoneMissing, RED_PHONE_KINDS } from '@/features/onboarding/util/onboarding'
import type { PermissionMap } from '@/features/onboarding/data-access/use-permissions'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Icon } from '@/lib/ui/icons'
import { Text } from '@/lib/ui/text'
import { color, radius, space } from '@/lib/ui/tokens'
import type { PermissionKind } from '../../../../modules/scry-native'

/** Лист A-100: «Red Phone needs 3 permissions…» — список с кнопкой и объяснением на каждое право; «Continue» выполняет действие и так. */
export function RedPhoneSheet({ status, request, onProceed, onClose }: { status: PermissionMap | null; request: (k: PermissionKind) => Promise<void>; onProceed: () => void; onClose: () => void }) {
  const missing = redPhoneMissing(status)
  return (
    <View accessibilityViewIsModal style={{ backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, gap: space[3], padding: space[4] }} testID="red-phone-sheet">
      <Text accessibilityRole="header" variant="heading">{t('redphone.sheet.title')}</Text>
      <Text tone="inkMuted" variant="bodySm">{t('redphone.sheet.desc')}</Text>
      {RED_PHONE_KINDS.map((kind) => {
        const granted = !missing.includes(kind) && status?.[kind] === 'granted'
        return (
          <View key={kind} style={{ borderTopColor: color.line, borderTopWidth: 1, gap: space[2], paddingTop: space[3] }}>
            <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
              {granted ? <Icon name="check" size={16} /> : null}
              <Text style={{ flex: 1 }} variant="body">{t(`permissions.${kind}.title`)}</Text>
            </View>
            <Text tone="inkMuted" variant="bodySm">{t(`permissions.${kind}.desc`)}</Text>
            {missing.includes(kind) ? <Button label={t('onboarding.perm.allow')} onPress={() => void request(kind)} small testID={`redphone-${kind}-grant`} variant="secondary" /> : null}
          </View>
        )
      })}
      <Button label={t(missing.length ? 'redphone.sheet.continue_anyway' : 'redphone.sheet.continue')} onPress={onProceed} testID="red-phone-sheet-continue" />
      <Button label={t('redphone.sheet.cancel')} onPress={onClose} testID="red-phone-sheet-cancel" variant="text" />
    </View>
  )
}
