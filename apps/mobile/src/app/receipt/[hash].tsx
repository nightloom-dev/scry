import { Stack, useLocalSearchParams } from 'expo-router'

import { ReceiptScreen } from '@/features/receipt/ui/receipt-screen'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { t } from '@/lib/i18n'

export default function Screen() {
  const { hash } = useLocalSearchParams<{ hash: string }>()
  return (
    <ShellUiPage contentClassName="pt-4">
      <Stack.Screen options={{ title: t('screen.receipt.title') }} />
      <ReceiptScreen hash={hash} />
    </ShellUiPage>
  )
}
