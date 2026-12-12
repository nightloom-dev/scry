import { View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { ellipsify } from '@/lib/format'
import { lang, t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { space } from '@/lib/ui/tokens'
import { RowList, Section, ValueRow } from './rows'

// Язык фиксируется по системной локали на старте (A-27): переключателя нет, строка показывает текущий.
const LANGUAGE_NAME = { en: 'English', ru: 'Русский' } as const

/** Общие: язык и кошелёк. Без аккаунта — кнопка подключения (на Seeker — нативная, §4.7). */
export function GeneralSection() {
  const { account, busy, connect } = useWalletSession()
  return (
    <Section title={t('settings.general')}>
      <RowList>
        <ValueRow label={t('settings.language')} value={LANGUAGE_NAME[lang]} />
        <ValueRow label={t('settings.wallet')} value={account ? ellipsify(account.address, 4) : t('settings.wallet_none')} valueTestID={account ? 'wallet-account' : undefined} />
      </RowList>
      {account ? null : (
        <View style={{ marginTop: space[3] }}>
          <WalletConnectButton button={<Button disabled={busy} label={t('wallet.connect')} onPress={() => void connect()} testID="wallet-connect" />} />
        </View>
      )}
    </Section>
  )
}
