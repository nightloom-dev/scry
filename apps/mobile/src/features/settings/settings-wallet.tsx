import { Button } from 'heroui-native/button'
import { Text, View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { SeekerSignInButton } from '@/features/wallet/ui/seeker-sign-in-button'
import { ellipsify } from '@/features/wallet/util/ellipsify'
import { t } from '@/lib/i18n'

export function SettingsWallet() {
  const { account, busy, connect, disconnect, path } = useWalletSession()

  return (
    <View className="gap-3">
      {account ? <Text className="text-muted" testID="wallet-account">{t('wallet.connected', { address: ellipsify(account.address) })}</Text> : null}
      {path === 'seeker' && !account ? (
        <SeekerSignInButton busy={busy} onPress={() => void connect()} />
      ) : (
        <Button isDisabled={busy} testID="wallet-connect" onPress={() => void (account ? disconnect() : connect())}>
          {t(account ? 'wallet.disconnect' : 'wallet.connect')}
        </Button>
      )}
    </View>
  )
}
