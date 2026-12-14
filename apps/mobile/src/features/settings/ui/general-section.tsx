import { useRouter, type Href } from 'expo-router'
import { View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { ellipsify } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { space } from '@/lib/ui/tokens'
import { Section, ValueRow } from './rows'
import { FactList } from '@/lib/ui/fact-row'

/** General: language and wallet. Without an account, a Connect button (native on Seeker). */
export function GeneralSection() {
  const { account, busy, connect } = useWalletSession()
  return (
    <Section title={t('settings.general')}>
      <FactList>
        <ValueRow label={t('settings.language')} value={t('settings.language_value')} />
        <ValueRow label={t('settings.wallet')} value={account ? ellipsify(account.address) : t('settings.wallet_none')} valueTestID={account ? 'wallet-account' : undefined} />
      </FactList>
      {account ? null : (
        <View style={{ marginTop: space[3] }}>
          <WalletConnectButton button={<Button disabled={busy} label={t('wallet.connect')} onPress={() => void connect()} testID="wallet-connect" />} />
        </View>
      )}
    </Section>
  )
}

/** One row into the guided Judge overview, for anyone who skipped onboarding. */
export function JudgeSection() {
  const router = useRouter()
  return (
    <Section title={t('judge.label')}>
      <FactList>
        <ValueRow accessibilityLabel={t('scan.judge_a11y')} label={t('onboarding.judge')} onPress={() => router.push('/judge' as Href)} testID="settings-judge" />
      </FactList>
    </Section>
  )
}
