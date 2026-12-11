import { View } from 'react-native'

import { PermissionBanner } from '@/features/onboarding/ui/permission-banner'
import { ShellUiStub } from '@/features/shell/ui/shell-ui-stub'

export default function Screen() {
  return (
    <View className="flex-1">
      <View className="px-4 pt-2">
        <PermissionBanner />
      </View>
      <ShellUiStub id="shields" />
    </View>
  )
}
