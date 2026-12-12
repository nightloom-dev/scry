import { Stack, useRouter, type Href } from 'expo-router'
import { type ReactNode, useEffect, useRef } from 'react'
import { Pressable, View } from 'react-native'

import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { OnboardingFrame } from '@/features/onboarding/ui/onboarding-frame'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { ellipsify } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Icon } from '@/lib/ui/icons'
import { BackHeader } from '@/lib/ui/page-header'
import { Text } from '@/lib/ui/text'
import { color, radius, space } from '@/lib/ui/tokens'

function ModeCard({ n, onPress, testID }: { n: 'sandbox' | 'drill'; onPress: () => void; testID: string }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={{ backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, padding: 20 }} testID={testID}>
      <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text tone="inkMuted" variant="label">{t(`judge.${n}.label`)}</Text>
        <Icon name="chevron" size={16} tone="inkFaint" />
      </View>
      <Text style={{ marginTop: space[2] }} variant="heading">{t(`judge.${n}.title`)}</Text>
      <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t(`judge.${n}.desc`)}</Text>
      <Text style={{ marginTop: space[3] }} tone="inkFaint" variant="label">{t(`judge.${n}.time`)}</Text>
    </Pressable>
  )
}

function CheckRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[4], justifyContent: 'space-between', minHeight: 44 }}>
      <Text tone="inkFaint" variant="label">{label}</Text>
      {children}
    </View>
  )
}

const Underlined = ({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) => (
  <Pressable accessibilityRole="link" onPress={onPress} style={{ borderBottomColor: color.ink, borderBottomWidth: 1 }} testID={testID}>
    <Text variant="data">{label}</Text>
  </Pressable>
)

/** Judge mode (макет Judge): Sandbox и Drill, чек-лист перед дриллом. Подключили кошелёк отсюда — сразу к дриллу. */
export function JudgeScreen() {
  const router = useRouter()
  const { account, connect } = useWalletSession()
  const { status } = usePermissions()
  const goDrillOnConnect = useRef(false)
  useEffect(() => {
    if (account && goDrillOnConnect.current) {
      goDrillOnConnect.current = false
      router.push('/drill' as Href)
    }
  }, [account, router])
  const connectHere = () => {
    goDrillOnConnect.current = true
    void connect()
  }

  return (
    <OnboardingFrame
      header={
        <View style={{ marginHorizontal: -space[3], marginTop: -10 }}>
          <BackHeader label={t('judge.label')} onBack={() => router.back()} testID="judge-header" />
        </View>
      }
    >
      <Stack.Screen options={{ headerShown: false }} />
      <Text accessibilityRole="header" style={{ marginTop: space[2] }} variant="title">{t('judge.title')}</Text>
      <Text style={{ marginTop: space[3] }} tone="inkMuted" variant="bodySm">{t('judge.desc')}</Text>
      <View style={{ gap: space[3], marginTop: 20 }}>
        <ModeCard n="sandbox" onPress={() => router.push('/sandbox' as Href)} testID="judge-sandbox" />
        <ModeCard n="drill" onPress={() => router.push('/drill' as Href)} testID="judge-drill" />
      </View>
      <Text style={{ marginTop: space[6] }} tone="inkFaint" variant="label">{t('judge.before')}</Text>
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[2] }}>
        <CheckRow label={t('judge.wallet')}>
          {account ? (
            <Text testID="wallet-account" variant="data">{t('judge.wallet_connected', { address: ellipsify(account.address) })}</Text>
          ) : (
            <WalletConnectButton button={<Underlined label={t('wallet.connect')} onPress={connectHere} testID="wallet-connect" />} />
          )}
        </CheckRow>
        <CheckRow label={t('judge.red_phone')}>
          {status?.fullScreenIntent === 'granted' ? (
            <Text variant="data">{t('onboarding.perm.state.allowed')}</Text>
          ) : (
            <Underlined label={t('judge.allow')} onPress={() => router.push('/onboarding/3' as Href)} testID="judge-allow" />
          )}
        </CheckRow>
      </View>
    </OnboardingFrame>
  )
}
