import { Stack, useLocalSearchParams } from 'expo-router'

import { ReceiptScreen } from '@/features/receipt/ui/receipt-screen'

export default function Screen() {
  const { hash } = useLocalSearchParams<{ hash: string }>()
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <ReceiptScreen hash={hash} />
    </>
  )
}
