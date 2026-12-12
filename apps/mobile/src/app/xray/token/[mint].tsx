import { Stack, useLocalSearchParams, useRouter } from 'expo-router'

import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { XrayTokenCard } from '@/features/xray/ui/xray-card'
import { t } from '@/lib/i18n'

export default function Screen() {
  const { mint } = useLocalSearchParams<{ mint: string }>()
  const router = useRouter()
  return (
    <ShellUiPage contentClassName="pt-4">
      <Stack.Screen options={{ title: t('screen.xray_token.title') }} />
      <XrayTokenCard mint={mint} onOpenToken={(m) => router.push({ pathname: '/xray/token/[mint]', params: { mint: m } })} />
    </ShellUiPage>
  )
}
