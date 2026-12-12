import { Stack, useLocalSearchParams } from 'expo-router'

import { ExitScreen } from '@/features/incident/ui/exit-screen'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { t } from '@/lib/i18n'

/** Deep link Red Phone: scry://exit?incident=<id>&pct=<50|100> (§4.10 п.5). */
export default function Screen() {
  const { incident, pct } = useLocalSearchParams<{ incident?: string; pct?: string }>()
  return (
    <ShellUiPage contentClassName="pt-4">
      <Stack.Screen options={{ title: t('screen.exit.title') }} />
      <ExitScreen key={`${incident}|${pct}`} incident={incident} pct={pct} />
    </ShellUiPage>
  )
}
