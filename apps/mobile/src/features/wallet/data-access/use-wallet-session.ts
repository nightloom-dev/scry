import { useQueryClient } from '@tanstack/react-query'
import { useWallet } from '@/features/wallet/data-access/use-wallet'
import { useToast } from 'heroui-native/toast'
import { useCallback } from 'react'

import { SGT_QUERY_KEY } from '@/features/wallet/data-access/sgt-query'
import { useNet } from '@/features/cluster/data-access/use-net'
import { useWalletBusy, withBusy } from '@/features/wallet/data-access/wallet-busy'
import { setDeclined, useWalletDeclined } from '@/features/wallet/data-access/wallet-declined'
import { classifyWalletError } from '@/features/wallet/util/wallet-error'
import { formatError } from '@/lib/format'
import { clearSession } from '@/lib/api/client'
import { api, secureTokenStore } from '@/lib/api/secure-store'
import { siwsLogin } from '@/lib/api/session'
import { t } from '@/lib/i18n'

/** Connect = MWA authorize с sign_in (SIWS) → siwsVerify → JWT в SecureStore. Отмена выбора кошелька — молча; отмена и отказ в подписи — ещё и `declined` (экран онбординга). */
export function useWalletSession() {
  const { account, disconnect, path, signIn } = useWallet()
  const { toast } = useToast()
  const busy = useWalletBusy()
  const net = useNet()
  const qc = useQueryClient()
  const declined = useWalletDeclined() // общий стор: на Seeker кнопка входа размонтируется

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
          // Не оставляем «Connected» без JWT.
          await leave()
          const kind = classifyWalletError(e, path)
          if (kind === 'cancelled' || kind === 'declined') setDeclined(true)
          if (kind !== 'cancelled') toast.show({ label: t('wallet.connect_failed'), description: formatError(e), variant: 'danger' })
        }
      })
    },
    [net, path, signIn, leave, toast, qc],
  )

  return { account, busy, connect, declined, disconnect: leave, path }
}
