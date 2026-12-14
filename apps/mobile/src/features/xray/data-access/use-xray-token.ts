import type { XrayTokenResponse } from '@scry/shared'
import { useQuery } from '@tanstack/react-query'

import { api as request } from '@/lib/api/secure-store'
import { deepRefetchInterval, pickVerdict } from '../util/xray-card'

/** Быстрый запрос X-Ray токена; общий ключ кеша с экраном токена и списком позиций «Щитов». */
export const xrayTokenQuery = (mint: string, wallet?: string) => ({
  queryKey: ['xray-token', mint, wallet],
  queryFn: () => request('xrayToken', { params: { mint }, query: { wallet } }),
})

/** §4.6 «Загрузка»: быстрый и глубокий запросы параллельно; глубокий заменяет вердикт. */
export function useXrayToken(mint: string, wallet?: string) {
  const opts = { params: { mint }, query: { wallet } }
  const quick = useQuery(xrayTokenQuery(mint, wallet))
  const deep = useQuery({ queryKey: ['xray-token-deep', mint, wallet], queryFn: () => request('xrayTokenDeep', opts), refetchInterval: deepRefetchInterval })
  const data: XrayTokenResponse | undefined = deep.data ?? quick.data
  const { verdict, refined } = pickVerdict(quick.data?.verdict, deep.data?.verdict)
  // «refining» висит только пока deep реально грузится (упал — остаётся quick без «уточнено»).
  return { data, verdict, refined, refining: deep.isPending, isLoading: !data && (quick.isPending || deep.isPending) }
}
