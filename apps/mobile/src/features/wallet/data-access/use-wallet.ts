import type { SiwsInput } from '@scry/shared'
import type { Transaction } from '@solana/kit'
import { SeekerConnect } from '@solana-mobile/seeker-connect-react-native'
import { type KitMobileWallet, useAuthorization, useMobileWallet } from '@wallet-ui/react-native-kit'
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
import { keepSignatures } from '@/features/wallet/util/keep-signatures'
import { encodeTransactions, seekerSignInToWallet } from '@/features/wallet/util/seeker-adapt'
import { fromWalletUi, type WalletSignInResult } from '@/lib/api/session'

type Mwa = ReturnType<typeof useMobileWallet>

/**
 * Единая поверхность кошелька (ADR-0012): Seeker Connect на Seeker, иначе MWA — useMobileWallet, но signAndSendTransactions собран через connectAnd (подписи переживают сбой endSession, A-63).
 * signIn отдаёт base64-строки в обоих путях; signAndSendTransactions — подписи (байты).
 * `maxTransactionsPerRequest` — только на Seeker-пути (capabilities авторизации); MWA режет по ошибке TOO_MANY_PAYLOADS.
 */
export function useWallet() {
  const mwa = useMobileWallet()
  // authorizeSession — как у wallet-ui signAndSendTransactions; нужен, чтобы вынуть подписи из transact до endSession (A-63)
  const { authorizeSession } = useAuthorization(mwa)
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
        // Тело = mwa.signAndSendTransactions (wallet-ui), но подписи ловим внутри transact: сбой endSession их не теряет.
        signAndSendTransactions: (txs: Transaction[], minContextSlot: bigint) =>
          keepSignatures<Uint8Array[]>((capture, markSent) =>
            mwa.connectAnd(async (wallet) => {
              await authorizeSession(wallet)
              markSent() // запрос ушёл в кошелёк: дальше любая ошибка = статус неизвестен (A-63)
              capture(await (wallet as KitMobileWallet).signAndSendTransactions({ minContextSlot: Number(minContextSlot), transactions: txs }))
            }),
          ),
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
        await syncSeekerAuth(r.address) // лимит батча из авторизации; адрес — из signIn, если restore пуст
        return seekerSignInToWallet(r)
      },
      // wallet-ui делает Number(minContextSlot) — тот же контракт и здесь.
      signAndSendTransactions: (txs: Transaction[], minContextSlot: bigint) =>
        SeekerConnect.signAndSendTransactions(encodeTransactions(txs), { minContextSlot: Number(minContextSlot) }),
    }
  }, [s, mwa.account, mwa.disconnect, mwa.signIn, mwa.connectAnd, authorizeSession])
}
