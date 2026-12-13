import { useQuery } from '@tanstack/react-query'
import { useWallet } from '@/features/wallet/data-access/use-wallet'
import { useEffect, useState } from 'react'

import { useNet } from '@/features/cluster/data-access/use-net'
import { api } from '@/lib/api/secure-store'
import { getSensitivity } from '@/lib/sensitivity'
import { armDefaults } from '../util/trade'

type Amount = { value: number; unit: 'USD' | 'SOL' }

/** §4.8 п.1: котировка с дебаунсом ввода; `settled` — котировка относится к текущей сумме (не к предыдущей). */
export function useTradeQuote(mint: string, amount: Amount | null, arm: boolean) {
  const wallet = useWallet().account?.address
  const net = useNet()
  const [debounced, setDebounced] = useState(amount)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(amount), 400)
    return () => clearTimeout(id)
  }, [amount?.value, amount?.unit])
  const quote = useQuery({
    enabled: !!wallet && !!debounced,
    queryKey: ['trade-quote', mint, wallet, net, debounced?.value, debounced?.unit, arm],
    queryFn: () => api('tradeQuote', { body: { mint, cluster: net, wallet: wallet!, amount: debounced!, arm: arm ? armDefaults(getSensitivity()) : null } }),
    retry: false,
    // Перезапрос к моменту протухания котировки (§4.8: цена в подписи = цена проверки).
    refetchInterval: (query) => (query.state.data ? Math.max(5000, Date.parse(query.state.data.expiresAt) - Date.now()) : false),
  })
  const settled = debounced?.value === amount?.value && debounced?.unit === amount?.unit
  return { quote, settled }
}
