import type { ArmParams, TxBundle } from '@scry/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'

import { useNet } from '@/features/cluster/data-access/use-net'
import { useSignBundle } from '@/features/wallet/data-access/use-sign-bundle'
import { api } from '@/lib/api/secure-store'
import { armBody, exitAllBody } from '../util/guard'

/** §4.9 «Щиты»: список Guard кошелька в выбранной сети. */
export function useGuards() {
  const net = useNet()
  const wallet = useMobileWallet().account?.address
  return useQuery({
    enabled: !!wallet,
    queryKey: ['guards', net, wallet],
    queryFn: () => api('guards', { query: { cluster: net } }),
    refetchInterval: 30_000,
  })
}

/** Взвод / отмена / выход из всех: prepare -> одна подпись -> txConfirm (общий `useSignBundle`); после — обновить список. */
export function useGuardActions() {
  const net = useNet()
  const wallet = useMobileWallet().account?.address
  const qc = useQueryClient()
  const sign = useSignBundle()
  const run = (prepare: () => Promise<{ bundle: TxBundle }>) =>
    sign.mutate(async () => (await prepare()).bundle, { onSettled: () => void qc.invalidateQueries({ queryKey: ['guards'] }) })
  const need = () => {
    if (!wallet) throw new Error('wallet not connected')
    return wallet
  }
  return {
    sign,
    arm: (mint: string, params: ArmParams) => run(() => api('guardPrepare', { body: armBody(mint, net, need(), params) })),
    cancel: (id: string) => run(() => api('guardCancelPrepare', { params: { id }, body: {} })),
    exitAll: () => run(() => api('exitPrepare', { body: exitAllBody(net, need()) })),
  }
}
