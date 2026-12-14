import { useCallback, useState } from 'react'

import { markRedPhoneSheetSeen, redPhoneSheetSeen } from './onboarding-flag'
import { usePermissions } from './use-permissions'
import { needsRedPhoneSheet, redPhoneMissing } from '../util/onboarding'

/**
 * Red Phone permissions are requested before the action that needs them, not in onboarding.
 * `gate(run, once)`: if anything is ungranted, open the sheet (`pending`), otherwise run at once; `once` (Arm) shows the sheet at most once.
 * `proceed` closes the sheet and runs the deferred action (permissions are optional); `close` only closes it.
 */
export function useRedPhoneGate() {
  const { status, request } = usePermissions()
  const [pending, setPending] = useState<(() => void) | null>(null)
  const gate = useCallback(
    (run: () => void, once = false) => {
      const missing = redPhoneMissing(status)
      if (!needsRedPhoneSheet(missing, once, redPhoneSheetSeen())) return run()
      markRedPhoneSheetSeen()
      setPending(() => run)
    },
    [status],
  )
  const close = useCallback(() => setPending(null), [])
  const proceed = useCallback(() => {
    pending?.()
    setPending(null)
  }, [pending])
  return { status, request, open: pending !== null, gate, close, proceed }
}
