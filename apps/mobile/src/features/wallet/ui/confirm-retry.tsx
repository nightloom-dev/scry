import { View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { needsRetry } from '@/features/wallet/util/sign-bundle'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Text } from '@/lib/ui/text'
import { space } from '@/lib/ui/tokens'

type Sign = { data?: Parameters<typeof needsRetry>[0] & { partial: boolean }; retryConfirm: () => void; retrying: boolean; sessionLost?: boolean }

/** «Check again» (A-60, SignStates 03) для всех экранов подписи: только txConfirm, без повторной отправки. `prefix` — `trade`|`guard`|`receipt` для строки partial. */
export function ConfirmRetry({ sign, prefix }: { sign: Sign; prefix: string }) {
  const { busy, connect } = useWalletSession()
  if (!sign.data || !needsRetry(sign.data)) return null
  return (
    <View style={{ gap: space[2] }}>
      {sign.data.partial ? <Text variant="bodySm">{t(`${prefix}.partial`)}</Text> : null}
      {sign.sessionLost ? (
        <>
          <Text variant="bodySm">{t('sign.session_expired')}</Text>
          <Button disabled={sign.retrying || busy} label={t('sign.sign_in')} onPress={() => void connect().then(sign.retryConfirm)} />
        </>
      ) : null}
      <Button disabled={sign.retrying} label={t('sign.retry_confirm')} onPress={sign.retryConfirm} />
    </View>
  )
}
