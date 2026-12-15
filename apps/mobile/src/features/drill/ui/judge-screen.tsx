import { Stack } from 'expo-router'
import { Pressable, useWindowDimensions, View } from 'react-native'

import { useJudgeTour } from '../data-access/use-judge-tour'
import { redPhoneMissing } from '@/features/onboarding/util/onboarding'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { JudgeTour } from './judge-tour'
import { ellipsify } from '@/lib/format'
import { t } from '@/lib/i18n'
import { LabelRow } from '@/lib/ui/fact-row'
import { Screen } from '@/lib/ui/screen'
import { Bone } from '@/lib/ui/skeleton'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'

const Underlined = ({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) => (
  <Pressable accessibilityRole="link" onPress={onPress} style={{ borderBottomColor: color.ink, borderBottomWidth: 1 }} testID={testID}>
    <Text variant="data">{label}</Text>
  </Pressable>
)

/** Judge mode: the guided tour from scan to result, then the checklist (wallet, Red Phone) it depends on. */
export function JudgeScreen() {
  const { account } = useWalletSession()
  const tour = useJudgeTour()
  const { status } = tour.rp
  const compact = useWindowDimensions().height < 700
  const redPhoneAllowed = !!status && redPhoneMissing(status).length === 0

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
          {!status ? (
            <View accessibilityLabel={t('ui.loading')} accessible><Bone h={14} w={56} /></View>
          ) : redPhoneAllowed ? (
            <Text variant="data">{t('permissions.granted')}</Text>
          ) : (
            <Underlined label={t('judge.allow')} onPress={tour.allowRedPhone} testID="judge-allow" />
          )}
        </LabelRow>
      </View>
    </>
  )

  return (
    <Screen back={t('judge.label')} scrollKey={tour.finished ? 'tour-done' : undefined} testID="judge" topGap={space[8]}>
      <Stack.Screen options={{ headerShown: false }} />
      <Text accessibilityRole="header" style={{ marginTop: space[2] }} variant="title">{t('judge.title')}</Text>
      {compact ? null : <Text style={{ marginTop: space[3] }} tone="inkMuted" variant="bodySm">{t('judge.desc')}</Text>}
      <JudgeTour tour={tour} />
      {checklist}
    </Screen>
  )
}
