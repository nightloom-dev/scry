import { useEffect } from 'react'
import { View } from 'react-native'

import type { WalletPath } from '@/features/wallet/util/wallet-path'
import { logSignError, signErrorView } from '@/features/wallet/util/sign-error-view'
import { t } from '@/lib/i18n'
import { Glyph } from '@/lib/ui/badge'
import { Text } from '@/lib/ui/text'
import { space } from '@/lib/ui/tokens'

/** Result of a failed signature (text is chosen by `signErrorView`). `failedKey` is a custom error string key,
 * `msg` is ready-made text used instead of `signErrorText` (receipt: WRONG_CLUSTER). The error carries a Failed label. */
export function SignErrorText({ error, failedKey, msg, path }: { error: unknown; failedKey?: string; msg?: string; path?: WalletPath }) {
  const v = signErrorView(error, failedKey, msg, path)
  useEffect(() => { if (v?.tone === 'error') logSignError(error) }, [error])
  if (!v) return null
  if (v.tone === 'muted') return <Text tone="inkMuted" variant="bodySm">{t(v.key, v.params)}</Text>
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: space[1] }}>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
        <Glyph shape="square" tone="danger" />
        <Text tone="danger" variant="label">{t('sign.state_failed')}</Text>
      </View>
      <Text tone="danger" variant="bodySm">{t(v.key, v.params)}</Text>
    </View>
  )
}
