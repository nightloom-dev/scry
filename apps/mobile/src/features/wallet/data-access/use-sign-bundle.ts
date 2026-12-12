import type { TxBundle } from '@scry/shared'
import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit'
import { useMutation } from '@tanstack/react-query'
import { useWallet } from '@/features/wallet/data-access/use-wallet'
import { useRef } from 'react'

import { api } from '@/lib/api/secure-store'
import { isStatusUnknownFor, isTooManyPayloads, pairSignatures, planBatches } from '../util/sign-bundle'

type Confirm = 'confirmed' | 'failed' | 'unknown'

/**
 * §4.7/4.8 п.4: показанный пользователю bundle -> один signAndSendTransactions -> txConfirm по каждой подписи (Trade и Escape Hatch).
 * Ошибка кошелька без единой подписи — бросаем (отмену UI отфильтрует); с префиксом подписей — `partial`.
 * Параллельный `mutate` игнорируется (двойной тап не даёт двух подписей) — защита одна на все фичи.
 */
export function useSignBundle() {
  const { signAndSendTransactions, path, maxTransactionsPerRequest } = useWallet()
  const sending = useRef(false)
  const m = useMutation({
    onSettled: () => { sending.current = false },
    mutationFn: async (bundle: TxBundle) => {
      const enc = getBase64Encoder()
      const b58 = getBase58Decoder()
      const dec = getTransactionDecoder()
      const txs = bundle.transactions.map((u) => dec.decode(enc.encode(u.tx)))
      const toB58 = (bytes: Uint8Array) => b58.decode(bytes)
      const sigs: string[] = []
      const send = async (batches: (typeof txs)[]) => {
        for (const b of batches) {
          for (const s of await signAndSendTransactions(b, 0n)) sigs.push(toB58(s))
        }
      }
      // Батч §4.7: сначала всё одним вызовом; кошелёк с лимитом 1 отвечает TOO_MANY_PAYLOADS (-5) до подписи — тогда по одной.
      // ponytail: getCapabilities отдельной сессией кошелька = лишний экран; добавить, если wallet-ui отдаст.
      let walletError: unknown
      try {
        if (path === 'seeker') {
          // Seeker (A-60): кодов -5 нет, режем заранее по capabilities авторизации.
          await send(planBatches(txs, maxTransactionsPerRequest ?? txs.length))
        } else {
          try {
            await send([txs])
          } catch (e) {
            if (!isTooManyPayloads(e) || sigs.length) throw e
            await send(planBatches(txs, 1))
          }
        }
      } catch (e) {
        // MWA -4 / любая не-отказная ошибка Seeker: статус неизвестен — не ошибка и не повод включать кнопку обратно.
        if (isStatusUnknownFor(path, e)) return { signatures: sigs, confirms: [] as Confirm[], partial: false, unknown: true, walletError: undefined }
        if (!sigs.length) throw e
        walletError = e
      }
      // Сбой confirm (сеть) — не провал: транзакция уже ушла, статус неизвестен.
      const results = await Promise.allSettled(
        pairSignatures(bundle, sigs).map((p) => api('txConfirm', { body: { ...p, cluster: bundle.cluster } })),
      )
      const confirms: Confirm[] = results.map((r) => (r.status === 'rejected' ? 'unknown' : r.value.status === 'confirmed' ? 'confirmed' : r.value.status === 'failed' ? 'failed' : 'unknown'))
      return { signatures: sigs, confirms, partial: sigs.length < txs.length, unknown: false, walletError }
    },
  })
  const mutate: typeof m.mutate = (bundle, options) => {
    if (sending.current) return
    sending.current = true
    m.mutate(bundle, options)
  }
  return { ...m, mutate }
}
