import { Stack, useLocalSearchParams, useRouter } from 'expo-router'

import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { XrayRwaCard } from '@/features/xray/ui/rwa-card'
import { t } from '@/lib/i18n'

export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  return (
    <ShellUiPage contentClassName="pt-4">
      <Stack.Screen options={{ title: t('screen.xray_rwa.title') }} />
      <XrayRwaCard onOpenToken={(mint) => router.push({ pathname: '/xray/token/[mint]', params: { mint } })} query={id} />
    </ShellUiPage>
  )
}
