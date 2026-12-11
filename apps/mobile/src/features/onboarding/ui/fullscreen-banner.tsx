import { Button } from 'heroui-native/button'
import { Text, View } from 'react-native'

import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { showFullScreenBanner } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'

/** Баннер «полноэкранные тревоги выключены»; тап → системный запрос. */
export function FullScreenBanner() {
  const { status, request } = usePermissions()
  if (!showFullScreenBanner(status)) return null
  return (
    <View className="gap-2 rounded-xl bg-amber-100 p-3 dark:bg-amber-900" testID="fullscreen-banner">
      <Text className="text-neutral-900 dark:text-white">{t('permissions.banner.text')}</Text>
      <Button size="sm" testID="fullscreen-banner-enable" onPress={() => void request('fullScreenIntent')}>
        {t('permissions.banner.action')}
      </Button>
    </View>
  )
}
