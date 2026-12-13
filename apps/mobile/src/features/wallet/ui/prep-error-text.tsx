import { useEffect } from 'react'

import { logSignError, prepErrorText } from '@/features/wallet/util/sign-error-view'
import { Text } from '@/lib/ui/text'

/** Сбой подготовки bundle на сервере: понятный текст, сырая ошибка — только код в лог. */
export function PrepErrorText({ error }: { error: unknown }) {
  useEffect(() => { logSignError(error) }, [error])
  return <Text tone="danger" variant="bodySm">{prepErrorText(error)}</Text>
}
