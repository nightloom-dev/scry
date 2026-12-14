import { useQuery } from '@tanstack/react-query'

import { secureTokenStore } from '@/lib/api/secure-store'
import { hasSgt, SGT_QUERY_KEY } from './sgt-query'

/** Whether the wallet has a confirmed SGT (from the session); one place for Radar, profile and onboarding. */
export const useHasSgt = (enabled = true) => useQuery({ queryKey: SGT_QUERY_KEY, queryFn: () => hasSgt(secureTokenStore), enabled })
