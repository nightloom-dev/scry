import { Stack, useLocalSearchParams, useRouter } from 'expo-router'

import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { XrayTickerCard } from '@/features/xray/ui/ticker-card'
import { t } from '@/lib/i18n'

export default function Screen() {
  const { symbol } = useLocalSearchParams<{ symbol: string }>()
  const router = useRouter()
  return (
    <ShellUiPage contentClassName="pt-4">
      <Stack.Screen options={{ title: t('screen.xray_ticker.title') }} />
      <XrayTickerCard
        onOpenRwa={(id) => router.push({ pathname: '/xray/rwa/[id]', params: { id } })}
        onOpenToken={(mint) => router.push({ pathname: '/xray/token/[mint]', params: { mint } })}
        symbol={symbol}
      />
    </ShellUiPage>
  )
}
