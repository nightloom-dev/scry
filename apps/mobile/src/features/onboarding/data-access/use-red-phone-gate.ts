import { useCallback, useState } from 'react'

import { markRedPhoneSheetSeen, redPhoneSheetSeen } from './onboarding-flag'
import { usePermissions } from './use-permissions'
import { needsRedPhoneSheet, redPhoneMissing } from '../util/onboarding'

/**
 * A-100: набор Red Phone просим не в онбординге, а перед действием, которому он нужен.
 * `gate(run, once)`: есть невыданное → открыть лист (`pending`), иначе сразу `run`; `once` (Arm) — лист не чаще одного раза.
 * `proceed` закрывает лист и выполняет отложенное действие (права необязательны), `close` — только закрывает.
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
