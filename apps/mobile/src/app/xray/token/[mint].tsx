import { Stack, useLocalSearchParams } from 'expo-router'

import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { XrayTokenCard } from '@/features/xray/ui/xray-card'
import { t } from '@/lib/i18n'

export default function Screen() {
  const { mint } = useLocalSearchParams<{ mint: string }>()
  return (
    <ShellUiPage contentClassName="pt-4">
      <Stack.Screen options={{ title: t('screen.xray_token.title') }} />
      <XrayTokenCard mint={mint} />
    </ShellUiPage>
  )
}
