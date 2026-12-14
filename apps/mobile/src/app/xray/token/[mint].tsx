import { useLocalSearchParams, useRouter } from 'expo-router'

import { XrayScreen } from '@/features/shell/ui/xray-screen'
import { XrayTokenCard } from '@/features/xray/ui/xray-card'

/** Полный X-Ray токена (TokenCard). */
export default function Screen() {
  const { mint } = useLocalSearchParams<{ mint: string }>()
  const router = useRouter()
  return (
    <XrayScreen scan={{ kind: 'token', id: mint }}>
      <XrayTokenCard mint={mint} onOpenToken={(m) => router.push({ pathname: '/xray/token/[mint]', params: { mint: m } })} />
    </XrayScreen>
  )
}
