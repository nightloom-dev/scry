import type { TxBundle } from '@scry/shared'
import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit'
import { useMutation } from '@tanstack/react-query'
import { useWallet } from '@/features/wallet/data-access/use-wallet'
import { useRef } from 'react'

import { api } from '@/lib/api/secure-store'
import { confirmKnown, isStatusUnknownFor, isTooManyPayloads, planBatches } from '../util/sign-bundle'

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
      let unknown = false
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
        if (isStatusUnknownFor(path, e)) unknown = true
        else if (!sigs.length) throw e
        else walletError = e
      }
      // Известный префикс подписей подтверждаем всегда (в т.ч. при «статус неизвестен»); сбой confirm — не провал.
      const confirms = await confirmKnown(bundle, sigs, (p) => api('txConfirm', { body: { ...p, cluster: bundle.cluster } }))
      return { signatures: sigs, confirms, partial: !unknown && sigs.length < txs.length, unknown, walletError }
    },
  })
  const mutate: typeof m.mutate = (bundle, options) => {
    if (sending.current) return
    sending.current = true
    m.mutate(bundle, options)
  }
  return { ...m, mutate }
}
