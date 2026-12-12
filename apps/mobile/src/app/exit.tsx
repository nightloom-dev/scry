import { Stack, useLocalSearchParams } from 'expo-router'

import { ExitScreen } from '@/features/incident/ui/exit-screen'

/** Deep link Red Phone: scry://exit?incident=<id>&pct=<50|100> (§4.10 п.5). */
export default function Screen() {
  const { incident, pct } = useLocalSearchParams<{ incident?: string; pct?: string }>()
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <ExitScreen key={`${incident}|${pct}`} incident={incident} pct={pct} />
    </>
  )
}
