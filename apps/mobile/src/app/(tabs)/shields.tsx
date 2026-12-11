import { View } from 'react-native'

import { FullScreenBanner } from '@/features/onboarding/ui/fullscreen-banner'
import { ShellUiStub } from '@/features/shell/ui/shell-ui-stub'

export default function Screen() {
  return (
    <View className="flex-1">
      <View className="px-4 pt-2">
        <FullScreenBanner />
      </View>
      <ShellUiStub id="shields" />
    </View>
  )
}
