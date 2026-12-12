import { useState } from 'react'
import { View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { api } from '@/lib/api/secure-store'
import { formatError } from '@/lib/format'
import { t } from '@/lib/i18n'
import { HoldButton } from '@/lib/ui/button'
import { Text } from '@/lib/ui/text'
import { space } from '@/lib/ui/tokens'
import { Section, ValueRow } from './rows'
import { FactList } from '@/lib/ui/fact-row'

/** Данные: удаление (необратимо — раскрывает HoldButton, удержание 1.5 с) и отключение кошелька. Только с подключённым кошельком (нужен JWT). */
export function DataSection() {
  const { account, busy, disconnect } = useWalletSession()
  const [asking, setAsking] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!account) return null
  const remove = async () => {
    setError(null)
    setPending(true)
    try {
      await api('deleteMe')
      await disconnect()
      setAsking(false)
    } catch (e) {
      setError(`${t('settings.delete_failed')}: ${formatError(e)}`)
    } finally {
      setPending(false)
    }
  }
  return (
    <Section title={t('settings.data')}>
      <FactList>
        <ValueRow label={t('settings.delete_data')} onPress={() => setAsking(!asking)} testID="settings-delete-data" />
        {asking ? (
          <View style={{ gap: space[2], paddingBottom: space[3] }}>
            <Text tone="inkMuted" variant="bodySm">{t('settings.delete_hint')}</Text>
            <HoldButton disabled={busy || pending} label={t('settings.delete_hold')} onConfirm={() => void remove()} testID="settings-delete-hold" />
          </View>
        ) : null}
        {error ? <Text accessibilityLiveRegion="polite" testID="settings-delete-error" tone="danger" variant="bodySm">{error}</Text> : null}
        <ValueRow label={t('settings.disconnect')} onPress={() => void disconnect()} testID="wallet-disconnect" />
      </FactList>
    </Section>
  )
}
