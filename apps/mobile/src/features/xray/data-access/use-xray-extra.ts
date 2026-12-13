import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { useWallet } from '@/features/wallet/data-access/use-wallet'
import { api as request } from '@/lib/api/secure-store'

export const useXrayTicker = (symbol: string, enabled = true) =>
  useQuery({ queryKey: ['xray-ticker', symbol], queryFn: () => request('xrayTicker', { params: { symbol } }), enabled })

/** `viewer` — адрес подключённого кошелька пользователя для блока «You» (ADR-0024). */
export function useXrayWallet(address: string, token?: string, postTs?: string) {
  const viewer = useWallet().account?.address
  return useQuery({
    queryKey: ['xray-wallet', address, token, postTs, viewer],
    queryFn: () => request('xrayWallet', { params: { address }, query: { token, postTs, viewer } }),
    placeholderData: keepPreviousData,
  })
}

/** `wallet` — адрес подключённого кошелька для блока «You» (ADR-0024). */
export function useXrayRwa(query: string) {
  const wallet = useWallet().account?.address
  return useQuery({ queryKey: ['xray-rwa', query, wallet], queryFn: () => request('xrayRwa', { params: { query }, query: { wallet } }) })
}
