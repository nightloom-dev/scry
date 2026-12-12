import { Stack } from 'expo-router'

import { SandboxChat } from '@/features/sandbox/ui/sandbox-chat'
import { t } from '@/lib/i18n'

export default function Screen() {
  return (
    <>
      <Stack.Screen options={{ title: t('screen.sandbox.title') }} />
      <SandboxChat />
    </>
  )
}
