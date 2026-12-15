import { appStorage } from '@/lib/storage'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useWallet } from '@/features/wallet/data-access/use-wallet'

import { useNet } from '@/features/cluster/data-access/use-net'
import { useSignBundle } from '@/features/wallet/data-access/use-sign-bundle'
import { api } from '@/lib/api/secure-store'
import { prepareAnchor, readReceipts, saveReceipt, storeMemoSignature, type StoredReceipt } from '../util/receipts'

const KEY = ['receipts']

// The list is a synchronous local read, so it starts with data and never has a loading frame.
export const useReceipts = () => useQuery({ queryKey: KEY, queryFn: () => readReceipts(appStorage), initialData: () => readReceipts(appStorage), staleTime: Infinity })

export function useSaveReceipt() {
  const account = useWallet().account?.address
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (verdictId: string) => saveReceipt({ account, request: (id) => api('receipt', { body: { verdictId: id } }), kv: appStorage }, verdictId),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  })
}

/** Memo transaction: fresh memo from the server -> shared useSignBundle (txConfirm inside) -> signature into the list only after confirmed. */
export function useAnchorReceipt() {
  const account = useWallet().account?.address
  const net = useNet()
  const qc = useQueryClient()
  const sign = useSignBundle()
  const prep = useMutation({
    mutationFn: (r: StoredReceipt) => prepareAnchor({ account, net, request: (id) => api('receipt', { body: { verdictId: id } }), kv: appStorage }, r),
    onSuccess: (fresh) => {
      // One handler for the first outcome and the manual txConfirm retry; both are called from mutationFn, so they survive the screen closing.
      const store = (res: Parameters<typeof storeMemoSignature>[2]) => {
        storeMemoSignature(appStorage, fresh.hash, res)
        void qc.invalidateQueries({ queryKey: KEY })
      }
      sign.mutate(fresh.memo, { onSigned: store, onRetried: store })
    },
  })
  return { anchor: prep.mutate, prep, sign }
}
