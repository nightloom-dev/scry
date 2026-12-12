import type { SiwsInput } from '@scry/shared'
import type { Transaction } from '@solana/kit'
import { SeekerConnect } from '@solana-mobile/seeker-connect-react-native'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useEffect, useMemo, useSyncExternalStore } from 'react'

import { useNet } from '@/features/cluster/data-access/use-net'
import {
  configureSeeker,
  getSeekerState,
  initSeeker,
  setSeekerAddress,
  subscribeSeeker,
} from '@/features/wallet/data-access/seeker-wallet'
import { encodeTransactions, seekerSignInToWallet } from '@/features/wallet/util/seeker-adapt'
import { fromWalletUi, type WalletSignInResult } from '@/lib/api/session'

type Mwa = ReturnType<typeof useMobileWallet>

/**
 * Единая поверхность кошелька (ADR-0012): Seeker Connect на Seeker, иначе MWA — прямой проброс useMobileWallet.
 * signIn отдаёт base64-строки в обоих путях; signAndSendTransactions — подписи (байты).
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
        connect: mwa.connect,
        disconnect: mwa.disconnect,
        signIn: async (input: SiwsInput): Promise<WalletSignInResult> => fromWalletUi(await mwa.signIn(input as Parameters<Mwa['signIn']>[0])),
        signAndSendTransactions: mwa.signAndSendTransactions as (txs: Transaction[], minContextSlot?: bigint) => Promise<Uint8Array[]>,
      }
    }
    return {
      path: s.path,
      account: s.address ? { address: s.address } : undefined,
      connect: async () => {
        await configureSeeker(chain)
        const a = (await SeekerConnect.connect()).accounts[0]
        setSeekerAddress(a?.address)
        return a
      },
      disconnect: async () => {
        await SeekerConnect.disconnect()
        setSeekerAddress(undefined)
      },
      signIn: async (input: SiwsInput) => {
        await configureSeeker(input.chainId)
        const r = await SeekerConnect.signIn(input)
        setSeekerAddress(r.address)
        return seekerSignInToWallet(r)
      },
      signAndSendTransactions: (txs: Transaction[], minContextSlot?: bigint) =>
        SeekerConnect.signAndSendTransactions(encodeTransactions(txs), minContextSlot === undefined ? undefined : { minContextSlot: Number(minContextSlot) }),
    }
  }, [s, mwa.account, mwa.connect, mwa.disconnect, mwa.signIn, mwa.signAndSendTransactions, chain])
}
