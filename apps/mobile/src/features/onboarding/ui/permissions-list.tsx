import { Button } from 'heroui-native/button'
import { ActivityIndicator, Text, View } from 'react-native'

import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { PERMISSION_ORDER, permissionUiState } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'

/** Список прав §4.12: один компонент для шага 3 онбординга и экрана настроек. */
export function PermissionsList() {
  const { status, request } = usePermissions()
  if (!status) return <ActivityIndicator testID="permissions-loading" />
  return (
    <View className="gap-4" testID="permissions-list">
      {PERMISSION_ORDER.map((kind) => {
        const ui = permissionUiState(status[kind])
        return (
          <View key={kind} className="gap-1" testID={`permission-${kind}`}>
            <Text className="text-base font-semibold text-neutral-900 dark:text-white">{t(`permissions.${kind}.title`)}</Text>
            <Text className="text-muted">{t(`permissions.${kind}.desc`)}</Text>
            {ui === 'needs_action' ? (
              <Button size="sm" testID={`permission-${kind}-grant`} onPress={() => void request(kind)}>
                {t('permissions.grant')}
              </Button>
            ) : (
              <Text className="text-muted">{t(ui === 'granted' ? 'permissions.granted' : 'permissions.unavailable')}</Text>
            )}
          </View>
        )
      })}
    </View>
  )
}
