import { appStorage } from '@/lib/storage'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useWallet } from '@/features/wallet/data-access/use-wallet'

import { useNet } from '@/features/cluster/data-access/use-net'
import { useSignBundle } from '@/features/wallet/data-access/use-sign-bundle'
import { api } from '@/lib/api/secure-store'
import { prepareAnchor, readReceipts, saveReceipt, signatureToStore, type StoredReceipt, withMemoSignature } from '../util/receipts'

const KEY = ['receipts']

export const useReceipts = () => useQuery({ queryKey: KEY, queryFn: () => readReceipts(appStorage), staleTime: Infinity })

export function useSaveReceipt() {
  const account = useWallet().account?.address
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (verdictId: string) => saveReceipt({ account, request: (id) => api('receipt', { body: { verdictId: id } }), kv: appStorage }, verdictId),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  })
}

/** Memo-транзакция: свежий memo с сервера -> общий useSignBundle (txConfirm внутри) -> подпись в список только после confirmed. */
export function useAnchorReceipt() {
  const account = useWallet().account?.address
  const net = useNet()
  const qc = useQueryClient()
  const sign = useSignBundle()
  const prep = useMutation({
    mutationFn: (r: StoredReceipt) => prepareAnchor({ account, net, request: (id) => api('receipt', { body: { verdictId: id } }), kv: appStorage }, r),
    onSuccess: (fresh) => {
      // Тот же обработчик для первого результата и для ручного повтора txConfirm (A-60): memo не шлётся второй раз.
      const store = (res: Parameters<typeof signatureToStore>[0]) => {
        const sig = signatureToStore(res)
        if (sig) withMemoSignature(appStorage, fresh.hash, sig)
        void qc.invalidateQueries({ queryKey: KEY })
      }
      sign.mutate(fresh.memo, { onSuccess: store, onRetried: store })
    },
  })
  return { anchor: prep.mutate, prep, sign }
}
