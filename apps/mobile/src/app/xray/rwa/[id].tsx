import { useLocalSearchParams, useRouter } from 'expo-router'

import { XrayScreen } from '@/features/shell/ui/xray-screen'
import { XrayRwaCard } from '@/features/xray/ui/rwa-card'

/** Полный X-Ray реального актива (XRayRwa). */
export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  return (
    <XrayScreen scan={{ kind: 'rwa', id }}>
      <XrayRwaCard onOpenToken={(mint) => router.push({ pathname: '/xray/token/[mint]', params: { mint } })} query={id} />
    </XrayScreen>
  )
}
