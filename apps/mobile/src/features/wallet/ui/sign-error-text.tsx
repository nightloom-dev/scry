import { Text } from 'react-native'

import { signErrorView } from '@/features/wallet/util/sign-error-view'
import { t } from '@/lib/i18n'

/** Итог неудачной подписи (выбор текста — `signErrorView`). `failedKey` — свой ключ строки ошибки,
 * `msg` — готовый текст вместо `formatError` (receipt: WRONG_CLUSTER). */
export function SignErrorText({ error, failedKey, msg }: { error: unknown; failedKey?: string; msg?: string }) {
  const v = signErrorView(error, failedKey, msg)
  if (!v) return null
  return <Text className={v.tone === 'muted' ? 'text-muted' : 'text-red-700 dark:text-red-400'}>{t(v.key, v.params)}</Text>
}
