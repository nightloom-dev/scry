import { useQuery } from '@tanstack/react-query'

import { api } from '@/lib/api/secure-store'
import type { Filter } from '../util/discover'

/** The feed is cached by the server for 5 minutes; the client does not poll more often. */
export function useDiscover(filter: Filter) {
  return useQuery({
    queryKey: ['discover', filter],
    queryFn: () => api('discover', { query: { filter } }),
    staleTime: 5 * 60_000,
  })
}
