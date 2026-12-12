import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { createMMKV } from 'react-native-mmkv'

import { APP_STORAGE_ID } from '@/features/cluster/data-access/create-cluster-props'
import { useNet } from '@/features/cluster/data-access/use-net'
import { useSignBundle } from '@/features/wallet/data-access/use-sign-bundle'
import { api } from '@/lib/api/secure-store'
import { prepareAnchor, readReceipts, saveReceipt, signatureToStore, type StoredReceipt, withMemoSignature } from '../util/receipts'

const kv = createMMKV({ id: APP_STORAGE_ID })
const KEY = ['receipts']

export const useReceipts = () => useQuery({ queryKey: KEY, queryFn: () => readReceipts(kv), staleTime: Infinity })

export function useSaveReceipt() {
  const account = useMobileWallet().account?.address
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (verdictId: string) => saveReceipt({ account, request: (id) => api('receipt', { body: { verdictId: id } }), kv }, verdictId),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  })
}

/** Memo-транзакция: свежий memo с сервера -> общий useSignBundle (txConfirm внутри) -> подпись в список только после confirmed. */
export function useAnchorReceipt() {
  const account = useMobileWallet().account?.address
  const net = useNet()
  const qc = useQueryClient()
  const sign = useSignBundle()
  const prep = useMutation({
    mutationFn: (r: StoredReceipt) => prepareAnchor({ account, net, request: (id) => api('receipt', { body: { verdictId: id } }), kv }, r),
    onSuccess: (fresh) =>
      sign.mutate(fresh.memo, {
        onSuccess: (res) => {
          const sig = signatureToStore(res)
          if (sig) withMemoSignature(kv, fresh.hash, sig)
          void qc.invalidateQueries({ queryKey: KEY })
        },
      }),
  })
  return { anchor: prep.mutate, prep, sign }
}
