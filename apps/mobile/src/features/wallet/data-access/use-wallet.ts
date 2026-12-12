import type { SiwsInput } from '@scry/shared'
import type { Transaction } from '@solana/kit'
import { SeekerConnect } from '@solana-mobile/seeker-connect-react-native'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useEffect, useMemo, useSyncExternalStore } from 'react'

import { useNet } from '@/features/cluster/data-access/use-net'
import {
  clearSeekerAuth,
  configureSeeker,
  getSeekerState,
  initSeeker,
  subscribeSeeker,
  syncSeekerAuth,
} from '@/features/wallet/data-access/seeker-wallet'
import { encodeTransactions, seekerSignInToWallet } from '@/features/wallet/util/seeker-adapt'
import { fromWalletUi, type WalletSignInResult } from '@/lib/api/session'

type Mwa = ReturnType<typeof useMobileWallet>

/**
 * Единая поверхность кошелька (ADR-0012): Seeker Connect на Seeker, иначе MWA — прямой проброс useMobileWallet.
 * signIn отдаёт base64-строки в обоих путях; signAndSendTransactions — подписи (байты).
 * `maxTransactionsPerRequest` — только на Seeker-пути (capabilities авторизации); MWA режет по ошибке TOO_MANY_PAYLOADS.
 */
export function useWallet() {
  const mwa = useMobileWallet()
  const net = useNet()
  const chain = `solana:${net}`
  const s = useSyncExternalStore(subscribeSeeker, getSeekerState)
  // ponytail: configure один раз на процесс; смену сети делает signIn (configureSeeker)
  useEffect(() => void initSeeker(chain), [])

  return useMemo(() => {
    if (s.path !== 'seeker') {
      return {
        path: s.path,
        account: mwa.account,
        maxTransactionsPerRequest: undefined as number | undefined,
        disconnect: mwa.disconnect,
        signIn: async (input: SiwsInput): Promise<WalletSignInResult> => fromWalletUi(await mwa.signIn(input as Parameters<Mwa['signIn']>[0])),
        signAndSendTransactions: mwa.signAndSendTransactions as (txs: Transaction[], minContextSlot: bigint) => Promise<Uint8Array[]>,
      }
    }
    return {
      path: s.path,
      account: s.address ? { address: s.address } : undefined,
      maxTransactionsPerRequest: s.maxTransactionsPerRequest,
      disconnect: async () => {
        await SeekerConnect.disconnect()
        clearSeekerAuth()
      },
      signIn: async (input: SiwsInput) => {
        await configureSeeker(input.chainId)
        const r = await SeekerConnect.signIn(input)
        await syncSeekerAuth().catch(() => {}) // адрес и лимит батча из свежей авторизации; сбой не отменяет вход
        return seekerSignInToWallet(r)
      },
      // wallet-ui делает Number(minContextSlot) — тот же контракт и здесь.
      signAndSendTransactions: (txs: Transaction[], minContextSlot: bigint) =>
        SeekerConnect.signAndSendTransactions(encodeTransactions(txs), { minContextSlot: Number(minContextSlot) }),
    }
  }, [s, mwa.account, mwa.disconnect, mwa.signIn, mwa.signAndSendTransactions, chain])
}
