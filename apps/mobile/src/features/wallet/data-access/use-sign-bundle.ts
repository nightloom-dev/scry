import type { TxBundle } from '@scry/shared'
import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit'
import { useMutation } from '@tanstack/react-query'
import { useWallet } from '@/features/wallet/data-access/use-wallet'
import { useRef, useState } from 'react'

import { api } from '@/lib/api/secure-store'
import { isTooManyPayloads } from '../util/wallet-error'
import { notifySafe, planBatches, retryAndNotify, settleSign, watchSession } from '../util/sign-bundle'

/**
 * §4.7/4.8 п.4: показанный пользователю bundle -> один signAndSendTransactions -> txConfirm по каждой подписи (Trade и Escape Hatch).
 * Ошибка кошелька без единой подписи — бросаем (отмену UI отфильтрует); с префиксом подписей — `partial`.
 * Параллельный `mutate` игнорируется (двойной тап не даёт двух подписей) — защита одна на все фичи.
 */
export function useSignBundle() {
  const { signAndSendTransactions, path, maxTransactionsPerRequest } = useWallet()
  const sending = useRef(false)
  // Сессия сброшена (refresh отвергнут): повтор txConfirm бесполезен до нового входа — UI показывает Sign in.
  const [sessionLost, setSessionLost] = useState(false)
  const confirmFn = (cluster: TxBundle['cluster']) => (p: Parameters<Parameters<typeof settleSign>[4]>[0]) =>
    api('txConfirm', { body: { ...p, cluster } })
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
      let error: unknown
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
        error = e ?? new Error('wallet error')
      }
      const res = await settleSign(path, bundle, sigs, error, watchSession(confirmFn(bundle.cluster), () => setSessionLost(true)))
      notifySafe(onSigned.current, res) // как onRetried: из mutationFn, а не из mutate-колбэка — тот теряется при закрытии экрана
      return res
    },
  })
  // Повтор подтверждения (A-60): ручной, только txConfirm по известным подписям; результат заменяет итог подписи.
  const retry = useMutation({
    mutationFn: async (): Promise<NonNullable<typeof m.data>> => {
      setSessionLost(false)
      const { cluster } = m.variables!
      return retryAndNotify(m.variables!, (retry.data ?? m.data)!, watchSession(confirmFn(cluster), () => setSessionLost(true)), onRetried.current)
    },
    onSettled: () => { retrying.current = false },
  })
  const retrying = useRef(false)
  // `onSigned` — первый итог подписи, `onRetried` — итог успешного ручного повтора; оба вызываются внутри mutationFn.
  type Res = NonNullable<typeof m.data>
  const onRetried = useRef<(res: Res) => void>(undefined)
  const onSigned = useRef<(res: Res) => void>(undefined)
  const mutate = (bundle: TxBundle, options?: Parameters<typeof m.mutate>[1] & { onRetried?: (res: Res) => void; onSigned?: (res: Res) => void }) => {
    if (sending.current) return
    sending.current = true
    retry.reset()
    setSessionLost(false)
    const { onRetried: cb, onSigned: first, ...opts } = options ?? {}
    onRetried.current = cb
    onSigned.current = first
    m.mutate(bundle, opts)
  }
  const retryConfirmNow = () => {
    if (retrying.current || !m.data) return
    retrying.current = true
    retry.mutate()
  }
  const reset = () => { retry.reset(); m.reset() }
  return { ...m, data: retry.data ?? m.data, mutate, reset, retryConfirm: retryConfirmNow, retrying: retry.isPending, sessionLost }
}
