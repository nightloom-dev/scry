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
 * Single wallet surface (ADR-0012): Seeker Connect on Seeker, otherwise MWA via useMobileWallet, but signAndSendTransactions is built on connectAnd (signatures survive an endSession failure).
 * signIn returns base64 strings on both paths; signAndSendTransactions returns signatures (bytes).
 * `maxTransactionsPerRequest` exists only on the Seeker path (authorization capabilities); MWA splits on the TOO_MANY_PAYLOADS error.
 */
export function useWallet() {
  const mwa = useMobileWallet()
  // authorizeSession matches wallet-ui signAndSendTransactions; needed to pull signatures out of transact before endSession
  const { authorizeSession } = useAuthorization(mwa)
  const net = useNet()
  const chain = `solana:${net}`
  const s = useSyncExternalStore(subscribeSeeker, getSeekerState)
  // Limitation: configure runs once per process; signIn (configureSeeker) handles a network change
  useEffect(() => void initSeeker(chain), [])

  return useMemo(() => {
    if (s.path !== 'seeker') {
      return {
        path: s.path,
        account: mwa.account,
        maxTransactionsPerRequest: undefined as number | undefined,
        disconnect: mwa.disconnect,
        signIn: async (input: SiwsInput): Promise<WalletSignInResult> => fromWalletUi(await mwa.signIn(input as Parameters<Mwa['signIn']>[0])),
        // Body = mwa.signAndSendTransactions (wallet-ui), but signatures are captured inside transact so an endSession failure does not lose them.
        signAndSendTransactions: (txs: Transaction[], minContextSlot: bigint) =>
          keepSignatures<Uint8Array[]>((capture, markSent) =>
            mwa.connectAnd(async (wallet) => {
              await authorizeSession(wallet)
              markSent() // from here the request goes to the wallet: any later error means status unknown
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
        await syncSeekerAuth(r.address) // batch limit from the authorization; address from signIn if restore is empty
        return seekerSignInToWallet(r)
      },
      // wallet-ui does Number(minContextSlot); same contract here.
      signAndSendTransactions: (txs: Transaction[], minContextSlot: bigint) =>
        SeekerConnect.signAndSendTransactions(encodeTransactions(txs), { minContextSlot: Number(minContextSlot) }),
    }
  }, [s, mwa.account, mwa.disconnect, mwa.signIn, mwa.connectAnd, authorizeSession])
}
