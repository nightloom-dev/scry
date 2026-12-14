import type { XrayTokenResponse } from '@scry/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import { api as request } from '@/lib/api/secure-store'
import { deepPolling, deepRefetchInterval, pickVerdict } from '../util/xray-card'

/** Быстрый запрос X-Ray токена; общий ключ кеша с экраном токена и списком позиций «Щитов». */
export const xrayTokenQuery = (mint: string, wallet?: string) => ({
  queryKey: ['xray-token', mint, wallet],
  queryFn: () => request('xrayToken', { params: { mint }, query: { wallet } }),
})

/** §4.6 «Загрузка»: быстрый и глубокий запросы параллельно; глубокий заменяет вердикт. */
export function useXrayToken(mint: string, wallet?: string) {
  const opts = { params: { mint }, query: { wallet } }
  const quick = useQuery(xrayTokenQuery(mint, wallet))
  const deepKey = ['xray-token-deep', mint, wallet]
  const deep = useQuery({ queryKey: deepKey, queryFn: () => request('xrayTokenDeep', opts), refetchInterval: deepRefetchInterval })
  const deepState = useQueryClient().getQueryState<XrayTokenResponse>(deepKey)
  const data: XrayTokenResponse | undefined = deep.data ?? quick.data
  const { verdict, refined } = pickVerdict(quick.data?.verdict, deep.data?.verdict)
  // «refining» — пока deep грузится или опрос partial ещё идёт; после конца опроса остаётся пометка «часть данных недоступна».
  const refining = deep.isPending || (!!deepState && deepPolling(deepState))
  return { data, verdict, refined, refining, isLoading: !data && (quick.isPending || deep.isPending) }
}
