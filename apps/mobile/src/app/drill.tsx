import { Stack } from 'expo-router'

import { DrillScreen } from '@/features/drill/ui/drill-screen'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { t } from '@/lib/i18n'

export default function Screen() {
  return (
    <ShellUiPage contentClassName="pt-4">
      <Stack.Screen options={{ title: t('screen.drill.title') }} />
      <DrillScreen />
    </ShellUiPage>
  )
}
