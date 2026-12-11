import type { TradeQuoteResponse } from '@scry/shared'
import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useEffect, useState } from 'react'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { api } from '@/lib/api/secure-store'
import { DEFAULT_ARM, isTooManyPayloads, pairSignatures, planBatches } from '../util/trade'

type Amount = { value: number; unit: 'USD' | 'SOL' }

/** §4.8 п.1: котировка с дебаунсом ввода суммы; `arm` — взвод сразу (дефолты §4.9). */
export function useTradeQuote(mint: string, amount: Amount | null, arm: boolean) {
  const wallet = useMobileWallet().account?.address
  const net = useAppCluster().cluster.id === 'solana:mainnet' ? 'mainnet' : 'devnet'
  const [debounced, setDebounced] = useState(amount)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(amount), 400)
    return () => clearTimeout(id)
  }, [amount?.value, amount?.unit])
  return useQuery({
    enabled: !!wallet && !!debounced,
    queryKey: ['trade-quote', mint, wallet, net, debounced?.value, debounced?.unit, arm],
    queryFn: () => api('tradeQuote', { body: { mint, cluster: net, wallet: wallet!, amount: debounced!, arm: arm ? DEFAULT_ARM : null } }),
    retry: false,
  })
}

/** §4.7/4.8 п.4: bundle -> один signAndSendTransactions -> txConfirm по каждой подписи. Отмена в кошельке — тихо (`undefined`). */
export function useExecuteTrade() {
  const { signAndSendTransactions } = useMobileWallet()
  const net = useAppCluster().cluster.id === 'solana:mainnet' ? 'mainnet' : 'devnet'
  return useMutation({
    mutationFn: async (q: TradeQuoteResponse) => {
      if (!q.bundle) throw new Error('no bundle')
      const enc = getBase64Encoder()
      const dec = getTransactionDecoder()
      const txs = q.bundle.transactions.map((u) => dec.decode(enc.encode(u.tx)))
      const b58 = getBase58Decoder()
      // Число транзакций в батче §4.7: сначала всё одним вызовом; кошелёк с лимитом 1 отвечает ERROR_TOO_MANY_PAYLOADS
      // до подписи — тогда по одной. ponytail: getCapabilities отдельной сессией кошелька = лишний экран; добавить, если wallet-ui отдаст.
      const send = async (batches: typeof txs[]) => {
        const sigs: string[] = []
        for (const b of batches) for (const s of await signAndSendTransactions(b, 0n)) sigs.push(b58.decode(s))
        return sigs
      }
      let sigs: string[]
      try {
        sigs = await send([txs])
      } catch (e) {
        if (!isTooManyPayloads(e)) throw e
        sigs = await send(planBatches(txs, 1))
      }
      const confirms = await Promise.all(
        pairSignatures(q.bundle, sigs).map((p) => api('txConfirm', { body: { ...p, cluster: net } })),
      )
      return { signatures: sigs, confirms }
    },
  })
}
