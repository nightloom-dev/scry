import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { wasAssistantAssigned } from '@/features/onboarding/data-access/onboarding-flag'
import { assistantLost, bannerKind } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'
import { NoticeBanner } from '@/lib/ui/states'

/** Баннер §4.12: невыданное критичное право; тап → системный запрос. */
export function PermissionBanner() {
  const { status, request } = usePermissions()
  const kind = bannerKind(status)
  if (!kind) return null
  return <NoticeBanner action={{ label: t('permissions.banner.action'), onPress: () => void request(kind), testID: 'permission-banner-enable' }} testID="permission-banner" text={t(`permissions.banner.${kind}`)} />
}

/** §4.3.1: роль ассистента сброшена после переустановки; тап → запрос роли. */
export function AssistantLostBanner() {
  const { status, request } = usePermissions()
  if (!assistantLost(wasAssistantAssigned(), status)) return null
  return (
    <NoticeBanner
      action={{ label: t('permissions.banner.assistant_restore'), onPress: () => void request('assistant'), testID: 'assistant-lost-banner-restore' }}
      testID="assistant-lost-banner"
      text={t('permissions.banner.assistant_lost')}
    />
  )
}
