import type { StyleProp, ViewStyle } from 'react-native'
import { View } from 'react-native'

import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { wasAssistantAssigned } from '@/features/onboarding/data-access/onboarding-flag'
import { assistantLost, bannerKind } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'
import { NoticeBanner } from '@/lib/ui/states'
import { space } from '@/lib/ui/tokens'

/**
 * Баннеры прав: §4.12 — невыданное критичное право (тап → системный запрос; `permission=false` скрывает);
 * §4.3.1 — роль ассистента сброшена после переустановки (тап → запрос роли). Нет баннеров — ничего не рендерится.
 */
export function PermissionBanners({ permission = true, style }: { permission?: boolean; style?: StyleProp<ViewStyle> }) {
  const { status, request } = usePermissions()
  const kind = permission ? bannerKind(status) : null
  const lost = assistantLost(wasAssistantAssigned(), status)
  if (!kind && !lost) return null
  return (
    <View style={[{ gap: space[2] }, style]}>
      {kind ? <NoticeBanner action={{ label: t('permissions.banner.action'), onPress: () => void request(kind), testID: 'permission-banner-enable' }} testID="permission-banner" text={t(`permissions.banner.${kind}`)} /> : null}
      {lost ? (
        <NoticeBanner
          action={{ label: t('permissions.banner.assistant_restore'), onPress: () => void request('assistant'), testID: 'assistant-lost-banner-restore' }}
          testID="assistant-lost-banner"
          text={t('permissions.banner.assistant_lost')}
        />
      ) : null}
    </View>
  )
}
