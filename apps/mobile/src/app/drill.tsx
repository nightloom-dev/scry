import { Stack } from 'expo-router'

import { DrillScreen } from '@/features/drill/ui/drill-screen'

export default function Screen() {
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <DrillScreen />
    </>
  )
}
