import { useQuery } from '@tanstack/react-query'

import { secureTokenStore } from '@/lib/api/secure-store'
import { hasSgt, SGT_QUERY_KEY } from './sgt-query'

/** Есть ли у кошелька подтверждённый SGT (из сессии); одна точка для Radar, профиля и онбординга. */
export const useHasSgt = (enabled = true) => useQuery({ queryKey: SGT_QUERY_KEY, queryFn: () => hasSgt(secureTokenStore), enabled })
