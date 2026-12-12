import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useQueryClient } from '@tanstack/react-query'
import { useToast } from 'heroui-native/toast'
import { useCallback } from 'react'

import { SGT_QUERY_KEY } from '@/features/wallet/data-access/sgt-query'
import { useNet } from '@/features/cluster/data-access/use-net'
import { useWalletBusy, withBusy } from '@/features/wallet/data-access/wallet-busy'
import { isWalletCanceled } from '@/features/wallet/util/is-wallet-canceled'
import { formatError } from '@/features/wallet/util/format-error'
import { clearSession } from '@/lib/api/client'
import { api, secureTokenStore } from '@/lib/api/secure-store'
import { fromWalletUi, siwsLogin } from '@/lib/api/session'
import { t } from '@/lib/i18n'

/** Connect = MWA authorize с sign_in (SIWS) → siwsVerify → JWT в SecureStore. Отмена выбора кошелька — молча. */
export function useWalletSession() {
  const { account, disconnect, signIn } = useMobileWallet()
  const { toast } = useToast()
  const busy = useWalletBusy()
  const net = useNet()
  const qc = useQueryClient()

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
      await withBusy(async () => {
        try {
          await siwsLogin(api, net, async (input) => fromWalletUi(await signIn(input as Parameters<typeof signIn>[0])))
          await qc.invalidateQueries({ queryKey: SGT_QUERY_KEY })
        } catch (e) {
          // Не оставляем «Connected» без JWT.
          await leave()
          if (!isWalletCanceled(e)) toast.show({ label: t('wallet.connect_failed'), description: formatError(e), variant: 'danger' })
        }
      })
    },
    [net, signIn, leave, toast, qc],
  )

  return { account, busy, connect, disconnect: leave }
}
