import { Text } from 'react-native'

import { formatError } from '@/features/wallet/util/format-error'
import { classifyWalletError } from '@/features/wallet/util/wallet-error'
import { t } from '@/lib/i18n'

/** Итог неудачной подписи: отказ — нейтральный текст, ошибка — красный; отмена выбора кошелька — тишина.
 * `failedKey` — свой ключ строки ошибки, `msg` — готовый текст вместо `formatError` (receipt: WRONG_CLUSTER). */
export function SignErrorText({ error, failedKey = 'trade.failed_msg', msg }: { error: unknown; failedKey?: string; msg?: string }) {
  const kind = classifyWalletError(error)
  if (kind === 'declined') return <Text className="text-muted">{t('trade.declined')}</Text>
  if (kind === 'cancelled') return null
  return <Text className="text-red-700 dark:text-red-400">{t(failedKey, { msg: msg ?? formatError(error) })}</Text>
}
