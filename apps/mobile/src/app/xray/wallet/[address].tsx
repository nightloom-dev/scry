import { Stack, useLocalSearchParams } from 'expo-router'

import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { XrayWalletCard } from '@/features/xray/ui/wallet-card'
import { t } from '@/lib/i18n'

export default function Screen() {
  const { address, token, postTs } = useLocalSearchParams<{ address: string; token?: string; postTs?: string }>()
  return (
    <ShellUiPage contentClassName="pt-4">
      <Stack.Screen options={{ title: t('screen.xray_wallet.title') }} />
      <XrayWalletCard address={address} postTimes={postTs ? [postTs] : undefined} token={token} />
    </ShellUiPage>
  )
}
