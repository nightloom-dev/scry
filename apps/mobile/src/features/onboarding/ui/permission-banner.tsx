import type { StyleProp, ViewStyle } from 'react-native'
import { View } from 'react-native'

import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { wasAssistantAssigned } from '@/features/onboarding/data-access/onboarding-flag'
import { assistantLost, bannerKind } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'
import { NoticeBanner } from '@/lib/ui/states'
import { space } from '@/lib/ui/tokens'

/**
 * Permission banners: an ungranted critical permission (tap -> system request; `permission=false` hides it);
 * the assistant role reset after reinstall (tap -> role request). No banners - nothing is rendered.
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
