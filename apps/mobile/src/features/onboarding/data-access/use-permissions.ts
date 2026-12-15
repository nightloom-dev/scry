import { useCallback, useEffect, useState } from 'react'
import { AppState } from 'react-native'

import { markAssistantAssigned } from './onboarding-flag'
import { ScryNative, type PermissionKind, type PermissionStatus } from '../../../../modules/scry-native'

export type PermissionMap = Record<PermissionKind, PermissionStatus>

/** Permission statuses; refreshed on return to the app (after the system settings screen). */
export function usePermissions() {
  const [status, setStatus] = useState<PermissionMap | null>(null)
  const refresh = useCallback(() => ScryNative.permissions.status().then((s) => {
    if (s.assistant === 'granted') markAssistantAssigned()
    setStatus(s)
  }, () => setStatus({} as PermissionMap)), [])
  useEffect(() => {
    void refresh()
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void refresh())
    return () => sub.remove()
  }, [refresh])
  const request = useCallback(
    async (kind: PermissionKind) => {
      await ScryNative.permissions.request(kind).catch(() => {})
      await refresh()
    },
    [refresh],
  )
  return { status, request }
}
