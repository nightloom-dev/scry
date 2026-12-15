import type { XrayTokenResponse } from '@scry/shared'
import { retryUnlessTimeout } from '@/lib/format'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import { api as request } from '@/lib/api/secure-store'
import { deepRefetchInterval, deepRefining, pickVerdict } from '../util/xray-card'

/** Fast X-Ray query for a token; the cache key is shared with the token screen and the Shields positions list. */
export const xrayTokenQuery = (mint: string, wallet?: string) => ({
  queryKey: ['xray-token', mint, wallet],
  queryFn: () => request('xrayToken', { params: { mint }, query: { wallet } }),
})

/** Loading: the fast and the deep query run in parallel; the deep one replaces the verdict. */
export function useXrayToken(mint: string, wallet?: string) {
  const opts = { params: { mint }, query: { wallet } }
  const quick = useQuery(xrayTokenQuery(mint, wallet))
  const deepKey = ['xray-token-deep', mint, wallet]
  const deep = useQuery({ queryKey: deepKey, queryFn: () => request('xrayTokenDeep', opts), refetchInterval: deepRefetchInterval, retry: retryUnlessTimeout(1) })
  const deepState = useQueryClient().getQueryState<XrayTokenResponse>(deepKey)
  const data: XrayTokenResponse | undefined = deep.data ?? quick.data
  const { verdict, refined } = pickVerdict(quick.data?.verdict, deep.data?.verdict)
  // "Refining…" while deep is loading or the partial poll is still running; after the poll ends, "Some data is missing" stays.
  const refining = deepRefining(deep, deepState)
  return { data, verdict, refined, refining, isLoading: !data && (quick.isPending || deep.isPending) }
}
