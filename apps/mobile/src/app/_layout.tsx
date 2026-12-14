import * as SplashScreen from 'expo-splash-screen'
import { Stack } from 'expo-router/stack'
import { View } from 'react-native'

import { markSplashHidden } from '@/lib/splash-state'
import { AppProviders } from '@/features/core/data-access/app-providers'
import { useNetReauth } from '@/features/wallet/data-access/use-net-reauth'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { NetworkBadge } from '@/features/shell/ui/network-badge'

// Hold the splash until the root's first layout; otherwise the onboarding animations start under it.
void SplashScreen.preventAutoHideAsync()

export default function Layout() {
  return (
    <AppProviders>
      <View
        onLayout={() => {
          void SplashScreen.hideAsync().finally(markSplashHidden)
        }}
        style={{ flex: 1 }}
      >
        <AppStack />
      </View>
    </AppProviders>
  )
}

function AppStack() {
  const { navigationHeaderOptions } = useTheme()
  useNetReauth()

  return (
    <Stack screenOptions={{ ...navigationHeaderOptions, animation: 'fade', gestureEnabled: true, headerRight: () => <NetworkBadge /> }}>
      <Stack.Screen name="index" options={{ animation: 'none', headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
    </Stack>
  )
}
