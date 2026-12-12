import { ActivityIndicator, Pressable, Text } from 'react-native'

import { needsRetry } from '@/features/wallet/util/sign-bundle'
import { t } from '@/lib/i18n'

type Sign = { data?: Parameters<typeof needsRetry>[0]; retryConfirm: () => void; retrying: boolean }

/** Кнопка «Retry confirmation» (A-60) для всех экранов подписи: только txConfirm, без повторной отправки. */
export function ConfirmRetry({ sign }: { sign: Sign }) {
  if (!sign.data || !needsRetry(sign.data)) return null
  return (
    <Pressable accessibilityRole="button" className="items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white" disabled={sign.retrying} onPress={sign.retryConfirm}>
      {sign.retrying ? <ActivityIndicator /> : <Text className="font-bold text-white dark:text-black">{t('sign.retry_confirm')}</Text>}
    </Pressable>
  )
}
