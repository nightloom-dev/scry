import { useQuery } from '@tanstack/react-query'

import { api } from '@/lib/api/secure-store'
import type { Filter } from '../util/discover'

/** §5.10: лента кешируется сервером раз в 5 мин, клиент не опрашивает чаще. */
export function useDiscover(filter: Filter) {
  return useQuery({
    queryKey: ['discover', filter],
    queryFn: () => api('discover', { query: { filter } }),
    staleTime: 5 * 60_000,
  })
}
