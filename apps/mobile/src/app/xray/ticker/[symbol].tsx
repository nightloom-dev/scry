import { useLocalSearchParams, useRouter } from 'expo-router'

import { XrayScreen } from '@/features/shell/ui/xray-screen'
import { XrayTickerCard } from '@/features/xray/ui/ticker-card'

/** Полный X-Ray тикера (XRayTicker). */
export default function Screen() {
  const { symbol } = useLocalSearchParams<{ symbol: string }>()
  const router = useRouter()
  return (
    <XrayScreen scan={{ kind: 'ticker', id: symbol }}>
      <XrayTickerCard
        onOpenRwa={(id) => router.push({ pathname: '/xray/rwa/[id]', params: { id } })}
        onOpenToken={(mint) => router.push({ pathname: '/xray/token/[mint]', params: { mint } })}
        symbol={symbol}
      />
    </XrayScreen>
  )
}
