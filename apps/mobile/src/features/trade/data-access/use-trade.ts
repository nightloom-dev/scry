import type { TradeQuoteResponse } from '@scry/shared'
import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useEffect, useState } from 'react'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { api } from '@/lib/api/secure-store'
import { DEFAULT_ARM, isTooManyPayloads, pairSignatures, planBatches, submittedPrefix } from '../util/trade'

type Amount = { value: number; unit: 'USD' | 'SOL' }

/** §4.8 п.1: котировка с дебаунсом ввода; `settled` — котировка относится к текущей сумме (не к предыдущей). */
export function useTradeQuote(mint: string, amount: Amount | null, arm: boolean) {
  const wallet = useMobileWallet().account?.address
  const net = useAppCluster().cluster.id === 'solana:mainnet' ? 'mainnet' : 'devnet'
  const [debounced, setDebounced] = useState(amount)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(amount), 400)
    return () => clearTimeout(id)
  }, [amount?.value, amount?.unit])
  const quote = useQuery({
    enabled: !!wallet && !!debounced,
    queryKey: ['trade-quote', mint, wallet, net, debounced?.value, debounced?.unit, arm],
    queryFn: () => api('tradeQuote', { body: { mint, cluster: net, wallet: wallet!, amount: debounced!, arm: arm ? DEFAULT_ARM : null } }),
    retry: false,
    // Перезапрос к моменту протухания котировки (§4.8: цена в подписи = цена проверки).
    refetchInterval: (query) => (query.state.data ? Math.max(1000, Date.parse(query.state.data.expiresAt) - Date.now()) : false),
  })
  const settled = debounced?.value === amount?.value && debounced?.unit === amount?.unit
  return { quote, settled }
}

type Confirm = 'confirmed' | 'failed' | 'unknown'

/**
 * §4.7/4.8 п.4: bundle -> один signAndSendTransactions -> txConfirm по каждой подписи.
 * Ошибка кошелька без единой подписи — бросаем (отмену UI отфильтрует); с префиксом подписей — `partial`.
 */
export function useExecuteTrade() {
  const { signAndSendTransactions } = useMobileWallet()
  return useMutation({
    mutationFn: async (q: TradeQuoteResponse) => {
      if (!q.bundle) throw new Error('no bundle')
      const enc = getBase64Encoder()
      const b58 = getBase58Decoder()
      const dec = getTransactionDecoder()
      const txs = q.bundle.transactions.map((u) => dec.decode(enc.encode(u.tx)))
      const toB58 = (bytes: Uint8Array) => b58.decode(bytes)
      const sigs: string[] = []
      const send = async (batches: (typeof txs)[]) => {
        for (const b of batches) {
          try {
            for (const s of await signAndSendTransactions(b, 0n)) sigs.push(toB58(s))
          } catch (e) {
            // NOT_SUBMITTED: часть батча могла уйти — подписи в data.
            for (const s of submittedPrefix(e)) sigs.push(toB58(enc.encode(s) as Uint8Array))
            throw e
          }
        }
      }
      // Батч §4.7: сначала всё одним вызовом; кошелёк с лимитом 1 отвечает TOO_MANY_PAYLOADS (-5) до подписи — тогда по одной.
      // ponytail: getCapabilities отдельной сессией кошелька = лишний экран; добавить, если wallet-ui отдаст.
      let walletError: unknown
      try {
        try {
          await send([txs])
        } catch (e) {
          if (!isTooManyPayloads(e) || sigs.length) throw e
          await send(planBatches(txs, 1))
        }
      } catch (e) {
        if (!sigs.length) throw e
        walletError = e
      }
      // Сбой confirm (сеть) — не провал: транзакция уже ушла, статус неизвестен.
      const results = await Promise.allSettled(
        pairSignatures(q.bundle, sigs).map((p) => api('txConfirm', { body: { ...p, cluster: q.bundle!.cluster } })),
      )
      const confirms: Confirm[] = results.map((r) => (r.status === 'rejected' ? 'unknown' : r.value.status === 'confirmed' ? 'confirmed' : r.value.status === 'failed' ? 'failed' : 'unknown'))
      return { signatures: sigs, confirms, partial: sigs.length < txs.length, walletError }
    },
  })
}
