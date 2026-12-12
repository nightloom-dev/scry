import { Stack, useLocalSearchParams } from 'expo-router'

import { IncidentScreen } from '@/features/incident/ui/incident-screen'

export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <IncidentScreen id={id} />
    </>
  )
}
