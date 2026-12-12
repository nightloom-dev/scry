import Constants from 'expo-constants'
import { Text, View } from 'react-native'

import { AppClusterSwitcher } from '@/features/core/ui/app-cluster-switcher'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { ShellUiThemeSwitcher } from '@/features/shell/ui/shell-ui-theme-switcher'
import { PermissionsList } from '@/features/onboarding/ui/permissions-list'
import { BubbleToggle } from '@/features/bubble/ui/bubble-toggle'
import { SkrStatus } from '@/features/settings/ui/skr-status'
import { SettingsWallet } from '@/features/wallet/ui/settings-wallet'
import { t } from '@/lib/i18n'
import packageJson from '../../../package.json'

export function SettingsFeatureEntry() {
  const appName = Constants.expoConfig?.name ?? 'Mobile'

  return (
    <ShellUiPage contentClassName="flex-1 justify-between gap-0">
      <View className="gap-6">
        <Text className="text-lg font-semibold text-neutral-900 dark:text-white">{t('network.label')}</Text>
        <AppClusterSwitcher />
        <SettingsWallet />
        <SkrStatus />
        <Text className="text-lg font-semibold text-neutral-900 dark:text-white">{t('permissions.title')}</Text>
        <PermissionsList />
        <BubbleToggle />
        <Text className="text-muted">{t('screen.settings.desc')}</Text>
        <ShellUiThemeSwitcher />
      </View>
      <Text className="w-full py-3 text-center text-muted">{`${appName} v${packageJson.version}`}</Text>
    </ShellUiPage>
  )
}
