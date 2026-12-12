import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useToast } from 'heroui-native/toast'
import { useCallback } from 'react'

import { useNet } from '@/features/cluster/data-access/use-net'
import { isBusy, useWalletBusy, withBusy } from '@/features/wallet/data-access/wallet-busy'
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

  const leave = useCallback(
    () =>
      withBusy(async () => {
        await disconnect().catch(() => {})
        await clearSession(secureTokenStore)
      }),
    [disconnect],
  )

  const connect = useCallback(
    async () => {
      if (isBusy()) return // двойной тап / reauth уже идёт
      await withBusy(async () => {
        try {
          await siwsLogin(api, net, async (input) => fromWalletUi(await signIn(input as Parameters<typeof signIn>[0])))
        } catch (e) {
          // Не оставляем «Connected» без JWT.
          await leave()
          if (!isWalletCanceled(e)) toast.show({ label: t('wallet.connect_failed'), description: formatError(e), variant: 'danger' })
        }
      })
    },
    [net, signIn, leave, toast],
  )

  return { account, busy, connect, disconnect: leave }
}
