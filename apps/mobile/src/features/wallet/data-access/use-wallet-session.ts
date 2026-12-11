import { useMobileWallet, type SignInPayload } from '@wallet-ui/react-native-kit'
import { useToast } from 'heroui-native/toast'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { isWalletCanceled } from '@/features/wallet/util/is-wallet-canceled'
import { formatError } from '@/features/wallet/util/format-error'
import { api, secureTokenStore } from '@/lib/api/secure-store'
import { logout, siwsLogin } from '@/lib/api/session'
import { t } from '@/lib/i18n'

/** Connect = MWA authorize с sign_in (SIWS) → siwsVerify → JWT в SecureStore. Отмена выбора кошелька — молча. */
export function useWalletSession() {
  const { account, disconnect, signIn } = useMobileWallet()
  const { cluster } = useAppCluster()
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const net = cluster.id === 'solana:mainnet' ? 'mainnet' : 'devnet'

  const connect = useCallback(async () => {
    setBusy(true)
    try {
      await siwsLogin(api, net, (input) => signIn(input as SignInPayload))
    } catch (e) {
      if (!isWalletCanceled(e)) toast.show({ label: t('wallet.connect_failed'), description: formatError(e), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }, [net, signIn, toast])

  const leave = useCallback(async () => {
    await disconnect().catch(() => {})
    await logout(secureTokenStore)
  }, [disconnect])

  // §3.4: смена сети при подключённом кошельке → повторный authorize + SIWS на новом кластере.
  const prevNet = useRef(net)
  useEffect(() => {
    if (prevNet.current !== net && account) void connect()
    prevNet.current = net
  }, [net, account, connect])

  return { account, busy, connect, disconnect: leave }
}
