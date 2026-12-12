import { Button } from 'heroui-native/button'
import { Text, View } from 'react-native'

import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { wasAssistantAssigned } from '@/features/onboarding/data-access/onboarding-flag'
import { assistantLost, bannerKind } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'

/** Баннер §4.12: невыданное критичное право; тап → системный запрос. */
export function PermissionBanner() {
  const { status, request } = usePermissions()
  const kind = bannerKind(status)
  if (!kind) return null
  return (
    <View className="gap-2 rounded-xl bg-amber-100 p-3 dark:bg-amber-900" testID="permission-banner">
      <Text className="text-neutral-900 dark:text-white">{t(`permissions.banner.${kind}`)}</Text>
      <Button size="sm" testID="permission-banner-enable" onPress={() => void request(kind)}>
        {t('permissions.banner.action')}
      </Button>
    </View>
  )
}

/** §4.3.1: роль ассистента сброшена после переустановки; тап → запрос роли. */
export function AssistantLostBanner() {
  const { status, request } = usePermissions()
  if (!assistantLost(wasAssistantAssigned(), status)) return null
  return (
    <View className="gap-2 rounded-xl bg-amber-100 p-3 dark:bg-amber-900" testID="assistant-lost-banner">
      <Text className="text-neutral-900 dark:text-white">{t('permissions.banner.assistant_lost')}</Text>
      <Button size="sm" testID="assistant-lost-banner-restore" onPress={() => void request('assistant')}>
        {t('permissions.banner.assistant_restore')}
      </Button>
    </View>
  )
}
