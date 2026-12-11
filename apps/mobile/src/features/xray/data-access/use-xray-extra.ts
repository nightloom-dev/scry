import { useQuery } from '@tanstack/react-query'

import { api as request } from '@/lib/api/secure-store'

export const useXrayTicker = (symbol: string) =>
  useQuery({ queryKey: ['xray-ticker', symbol], queryFn: () => request('xrayTicker', { params: { symbol } }) })

export const useXrayWallet = (address: string) =>
  useQuery({ queryKey: ['xray-wallet', address], queryFn: () => request('xrayWallet', { params: { address } }) })

export const useXrayRwa = (query: string) =>
  useQuery({ queryKey: ['xray-rwa', query], queryFn: () => request('xrayRwa', { params: { query } }) })
