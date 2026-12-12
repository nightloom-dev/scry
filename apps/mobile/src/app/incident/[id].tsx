import { Stack, useLocalSearchParams } from 'expo-router'

import { IncidentScreen } from '@/features/incident/ui/incident-screen'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { t } from '@/lib/i18n'

export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return (
    <ShellUiPage contentClassName="pt-4">
      <Stack.Screen options={{ title: t('screen.incident.title') }} />
      <IncidentScreen id={id} />
    </ShellUiPage>
  )
}
