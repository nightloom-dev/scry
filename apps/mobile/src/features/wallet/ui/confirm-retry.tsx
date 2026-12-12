import { ActivityIndicator, Pressable, Text } from 'react-native'

import { needsRetry } from '@/features/wallet/util/sign-bundle'
import { t } from '@/lib/i18n'

type Sign = { data?: Parameters<typeof needsRetry>[0] & { partial: boolean }; retryConfirm: () => void; retrying: boolean }

/** «Retry confirmation» (A-60) для всех экранов подписи: только txConfirm, без повторной отправки. `prefix` — `trade`|`guard` для строки partial. */
export function ConfirmRetry({ sign, prefix }: { sign: Sign; prefix: string }) {
  if (!sign.data || !needsRetry(sign.data)) return null
  return (
    <>
      {sign.data.partial ? <Text className="text-foreground">{t(`${prefix}.partial`)}</Text> : null}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: sign.retrying }} className="items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white" disabled={sign.retrying} onPress={sign.retryConfirm}>
        {sign.retrying ? <ActivityIndicator /> : <Text className="font-bold text-white dark:text-black">{t('sign.retry_confirm')}</Text>}
      </Pressable>
    </>
  )
}
