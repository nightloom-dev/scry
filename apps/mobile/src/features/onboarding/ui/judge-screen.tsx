import { Stack } from 'expo-router'
import { Pressable, useWindowDimensions, View } from 'react-native'

import { useRedPhoneGate } from '@/features/onboarding/data-access/use-red-phone-gate'
import { RedPhoneSheet } from '@/features/onboarding/ui/red-phone-sheet'
import { redPhoneMissing } from '@/features/onboarding/util/onboarding'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { ModeCards } from './mode-card'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { ellipsify } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { LabelRow } from '@/lib/ui/fact-row'
import { Screen } from '@/lib/ui/screen'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'

const Underlined = ({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) => (
  <Pressable accessibilityRole="link" onPress={onPress} style={{ borderBottomColor: color.ink, borderBottomWidth: 1 }} testID={testID}>
    <Text variant="data">{label}</Text>
  </Pressable>
)

/**
 * Judge mode: Sandbox and Drill, a checklist before the drill, and wallet connection below it.
 * On a short screen (e2e emulator, 320x640) the checklist goes above the cards and the cards drop their descriptions, so the targets fit without scrolling.
 */
export function JudgeScreen() {
  const { account, connect } = useWalletSession()
  const { status, request, open, gate, close, proceed } = useRedPhoneGate()
  const compact = useWindowDimensions().height < 700
  const redPhoneAllowed = !!status && redPhoneMissing(status).length === 0

  const cards = (
    <View style={{ marginTop: 20 }}>
      <ModeCards compact={compact} prefix="judge" />
    </View>
  )
  const checklist = (
    <>
      <Text style={{ marginTop: space[6] }} tone="inkFaint" variant="label">{t('judge.before')}</Text>
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[2] }}>
        <LabelRow label={t('judge.wallet')}>
          <Text testID={account ? 'wallet-account' : undefined} variant="data">
            {account ? t('judge.wallet_connected', { address: ellipsify(account.address) }) : t('judge.wallet_none')}
          </Text>
        </LabelRow>
        <LabelRow label={t('judge.red_phone')}>
          {redPhoneAllowed ? (
            <Text variant="data">{t('permissions.granted')}</Text>
          ) : (
            <Underlined label={t('judge.allow')} onPress={() => gate(() => {})} testID="judge-allow" />
          )}
        </LabelRow>
      </View>
      {open ? <View style={{ marginTop: space[3] }}><RedPhoneSheet after onClose={close} onProceed={proceed} request={request} status={status} /></View> : null}
      {account ? null : (
        <View style={{ marginTop: space[3] }}>
          <WalletConnectButton button={<Button label={t('wallet.connect')} onPress={() => void connect()} testID="wallet-connect" variant="secondary" />} />
        </View>
      )}
    </>
  )

  return (
    <Screen back={t('judge.label')} testID="judge" topGap={space[8]}>
      <Stack.Screen options={{ headerShown: false }} />
      <Text accessibilityRole="header" style={{ marginTop: space[2] }} variant="title">{t('judge.title')}</Text>
      {compact ? null : <Text style={{ marginTop: space[3] }} tone="inkMuted" variant="bodySm">{t('judge.desc')}</Text>}
      {compact ? checklist : cards}
      {compact ? cards : checklist}
    </Screen>
  )
}
