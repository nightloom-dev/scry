import { ActivityIndicator, Pressable, Text } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { needsRetry } from '@/features/wallet/util/sign-bundle'
import { t } from '@/lib/i18n'

type Sign = { data?: Parameters<typeof needsRetry>[0] & { partial: boolean }; retryConfirm: () => void; retrying: boolean; sessionLost?: boolean }

/** «Retry confirmation» (A-60) для всех экранов подписи: только txConfirm, без повторной отправки. `prefix` — `trade`|`guard`|`receipt` для строки partial. */
export function ConfirmRetry({ sign, prefix }: { sign: Sign; prefix: string }) {
  const { busy, connect } = useWalletSession()
  if (!sign.data || !needsRetry(sign.data)) return null
  return (
    <>
      {sign.data.partial ? <Text className="text-foreground">{t(`${prefix}.partial`)}</Text> : null}
      {sign.sessionLost ? (
        <>
          <Text className="text-foreground">{t('sign.session_expired')}</Text>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: sign.retrying || busy }} className="items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white" disabled={sign.retrying || busy} onPress={() => void connect().then(sign.retryConfirm)}>
            <Text className="font-bold text-white dark:text-black">{t('sign.sign_in')}</Text>
          </Pressable>
        </>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: sign.retrying }} className="items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white" disabled={sign.retrying} onPress={sign.retryConfirm}>
        {sign.retrying ? <ActivityIndicator /> : <Text className="font-bold text-white dark:text-black">{t('sign.retry_confirm')}</Text>}
      </Pressable>
    </>
  )
}
