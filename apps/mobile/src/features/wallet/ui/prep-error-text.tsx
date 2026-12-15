import { useEffect } from 'react'

import { logSignError, prepErrorText } from '@/features/wallet/util/sign-error-view'
import { Text } from '@/lib/ui/text'

/** Server-side bundle preparation failure: readable text; the raw error goes to the log only as a code. */
export function PrepErrorText({ error }: { error: unknown }) {
  useEffect(() => { logSignError(error) }, [error])
  return <Text tone="danger" variant="bodySm">{prepErrorText(error)}</Text>
}
