import { Button } from 'heroui-native/button'
import { Text, View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { ellipsify } from '@/features/wallet/util/ellipsify'
import { t } from '@/lib/i18n'

export function SettingsWallet() {
  const { account, busy, connect, disconnect } = useWalletSession()

  return (
    <View className="gap-3">
      {account ? <Text className="text-muted" testID="wallet-account">{t('wallet.connected', { address: ellipsify(account.address) })}</Text> : null}
      <WalletConnectButton
        button={
          <Button isDisabled={busy} testID="wallet-connect" onPress={() => void (account ? disconnect() : connect())}>
            {t(account ? 'wallet.disconnect' : 'wallet.connect')}
          </Button>
        }
      />
    </View>
  )
}
