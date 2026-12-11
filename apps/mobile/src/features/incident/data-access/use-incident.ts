import { useQuery } from '@tanstack/react-query'

import { api } from '@/lib/api/secure-store'

export const useIncident = (id: string) =>
  useQuery({ queryKey: ['incident', id], queryFn: () => api('incident', { params: { id } }) })

export const useIncidents = () => useQuery({ queryKey: ['incidents'], queryFn: () => api('incidents') })
