import { Stack, useLocalSearchParams } from 'expo-router'

import { ExitScreen } from '@/features/incident/ui/exit-screen'

/** Red Phone deep link: scry://exit?incident=<id>&pct=<50|100>. */
export default function Screen() {
  const { incident, pct } = useLocalSearchParams<{ incident?: string; pct?: string }>()
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <ExitScreen key={`${incident}|${pct}`} incident={incident} pct={pct} />
    </>
  )
}
