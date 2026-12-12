import { Text } from 'react-native'

import { useWallet } from '@/features/wallet/data-access/use-wallet'
import type { WalletPath } from '@/features/wallet/util/wallet-path'
import { signErrorView } from '@/features/wallet/util/sign-error-view'
import { t } from '@/lib/i18n'

/** Итог неудачной подписи (выбор текста — `signErrorView`). `failedKey` — свой ключ строки ошибки,
 * `msg` — готовый текст вместо `formatError` (receipt: WRONG_CLUSTER). */
export function SignErrorText({ error, failedKey, msg, path }: { error: unknown; failedKey?: string; msg?: string; path?: WalletPath }) {
  const walletPath = useWallet().path // путь кошелька один на рантайм: вызовы без `path` не расходятся с подписью
  const v = signErrorView(error, failedKey, msg, path ?? walletPath)
  if (!v) return null
  return <Text className={v.tone === 'muted' ? 'text-muted' : 'text-red-700 dark:text-red-400'}>{t(v.key, v.params)}</Text>
}
