import '../global.css'

import { Stack } from 'expo-router/stack'
import { AppProviders } from '@/features/core/data-access/app-providers'
import { useNetReauth } from '@/features/wallet/data-access/use-net-reauth'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { NetworkBadge } from '@/features/shell/ui/network-badge'

export default function Layout() {
  return (
    <AppProviders>
      <AppStack />
    </AppProviders>
  )
}

function AppStack() {
  const { navigationHeaderOptions } = useTheme()
  useNetReauth()

  return (
    <Stack screenOptions={{ ...navigationHeaderOptions, gestureEnabled: true, headerRight: () => <NetworkBadge /> }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
    </Stack>
  )
}
