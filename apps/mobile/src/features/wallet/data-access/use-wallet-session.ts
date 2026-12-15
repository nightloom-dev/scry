import { useQueryClient } from '@tanstack/react-query'
import { useWallet } from '@/features/wallet/data-access/use-wallet'
import { useCallback } from 'react'
import { Alert } from 'react-native'

import { SGT_QUERY_KEY } from '@/features/wallet/data-access/sgt-query'
import { useNet } from '@/features/cluster/data-access/use-net'
import { useWalletBusy, withBusy } from '@/features/wallet/data-access/wallet-busy'
import { setDeclined, useWalletDeclined } from '@/features/wallet/data-access/wallet-declined'
import { classifyWalletError } from '@/features/wallet/util/wallet-error'
import { connectErrorText } from '@/features/wallet/util/sign-error-view'
import { clearSession } from '@/lib/api/client'
import { api, secureTokenStore } from '@/lib/api/secure-store'
import { siwsLogin } from '@/lib/api/session'
import { t } from '@/lib/i18n'

/** Connect = MWA authorize with sign_in (SIWS) -> siwsVerify -> JWT in SecureStore. Dismissing the wallet picker is silent; canceling or refusing the signature also sets `declined` (onboarding screen). */
export function useWalletSession() {
  const { account, disconnect, path, signIn } = useWallet()
  const busy = useWalletBusy()
  const net = useNet()
  const qc = useQueryClient()
  const declined = useWalletDeclined() // shared store: on Seeker the sign-in button unmounts

  const leave = useCallback(
    () =>
      withBusy(async () => {
        await disconnect().catch(() => {})
        await clearSession(secureTokenStore)
        await qc.invalidateQueries({ queryKey: SGT_QUERY_KEY })
      }),
    [disconnect, qc],
  )

  const connect = useCallback(
    async () => {
      setDeclined(false)
      await withBusy(async () => {
        try {
          await siwsLogin(api, net, signIn)
          await qc.invalidateQueries({ queryKey: SGT_QUERY_KEY })
        } catch (e) {
          // Do not stay connected without a JWT.
          await leave()
          const kind = classifyWalletError(e, path)
          if (kind === 'cancelled' || kind === 'declined') setDeclined(true)
          if (kind !== 'cancelled') Alert.alert(t('wallet.connect_failed'), connectErrorText(e))
        }
      })
    },
    [net, path, signIn, leave, qc],
  )

  return { account, busy, connect, declined, disconnect: leave, path }
}
