import { useEffect, useRef } from 'react'
import { View } from 'react-native'

import { OnboardingFrame, StepHeader } from '@/features/onboarding/ui/onboarding-frame'
import { useHasSgt } from '@/features/wallet/data-access/use-has-sgt'
import { setDeclined } from '@/features/wallet/data-access/wallet-declined'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { SignStepList, SignStepRow } from '@/features/wallet/ui/sign-in-steps'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { ellipsify } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Text } from '@/lib/ui/text'
import { space } from '@/lib/ui/tokens'

const Title = ({ k }: { k: string }) => <Text accessibilityRole="header" style={{ marginTop: space[6] }} variant="title">{t(k)}</Text>
const Proof = () => <Text style={{ marginTop: space[4] }} tone="inkMuted" variant="bodySm">{t('onboarding.wallet.proof')}</Text>
/** Строка 03: до входа «проверим после», после подписи — результат (SGT необязателен, поэтому «не найден» — не ошибка). */
function SgtRow({ signedIn = false }: { signedIn?: boolean }) {
  const sgt = useHasSgt(signedIn)
  if (!signedIn || sgt.data === undefined) return <SignStepRow dim={!signedIn} mark={signedIn ? 'active' : 'idle'} n="03" sub={t(signedIn ? 'onboarding.wallet.sgt_checking' : 'onboarding.wallet.sgt_sub')} title={t('onboarding.wallet.sgt')} />
  return sgt.data
    ? <SignStepRow mark="done" n="03" sub={t('onboarding.wallet.sgt_found')} title={t('onboarding.wallet.sgt')} />
    : <SignStepRow dim mark="idle" n="03" sub={t('onboarding.wallet.sgt_none')} title={t('onboarding.wallet.sgt')} />
}

/**
 * Шаг 2: подключение кошелька. Состояния — по useWalletSession: ждём подпись (ConnectSigning, busy),
 * отказ (ConnectDeclined, `declined`), иначе выбор / подключено. Отмены посреди подписи нет: MWA/Seeker сессию не прерываем.
 */
export function StepWallet({ onNext }: { onNext: () => void }) {
  const { account, busy, connect, declined, path } = useWalletSession()
  // Адрес, показанный в строке 01, переживает откат сессии при отказе (leave() чистит account).
  const seen = useRef<string | null>(null)
  if (account) seen.current = account.address
  const address = seen.current ? ellipsify(seen.current) : undefined
  useEffect(() => setDeclined(false), []) // старый отказ не показываем при повторном заходе на шаг
  const header = <StepHeader step={2} />

  if (busy) {
    return (
      <OnboardingFrame header={header}>
        <Title k="onboarding.wallet.signin_title" />
        <SignStepList>
          <SignStepRow
            mark={address ? 'done' : 'active'}
            n="01"
            sub={address ?? t('onboarding.wallet.row_waiting')}
            subKind={address ? 'data' : 'label'}
            title={t('onboarding.wallet.row_connected')}
          />
          <SignStepRow dim={!address} mark={address ? 'active' : 'idle'} n="02" sub={t(path === 'seeker' ? 'onboarding.wallet.siws_seeker' : 'onboarding.wallet.siws')} title={t('onboarding.wallet.row_sign')} />
          <SgtRow />
        </SignStepList>
        <Proof />
      </OnboardingFrame>
    )
  }

  if (declined && !account) {
    return (
      <OnboardingFrame
        footer={
          <View style={{ gap: space[2] }}>
            <Button label={t('ui.try_again')} onPress={() => void connect()} testID="wallet-retry" />
            <Button label={t('onboarding.skip_now')} onPress={onNext} testID="onboarding-skip" variant="secondary" />
          </View>
        }
        header={header}
      >
        <Title k="onboarding.wallet.declined_title" />
        <SignStepList>
          <SignStepRow dim={!address} mark={address ? 'done' : 'idle'} n="01" sub={address} subKind="data" title={t(address ? 'onboarding.wallet.row_connected' : 'onboarding.wallet.row_not_connected')} />
          <SignStepRow mark="failed" n="02" sub={t('onboarding.wallet.row_declined_sub')} title={t('onboarding.wallet.row_declined')} />
          <SgtRow />
        </SignStepList>
        <Proof />
      </OnboardingFrame>
    )
  }

  if (account) {
    return (
      <OnboardingFrame footer={<Button label={t('onboarding.continue')} onPress={onNext} testID="onboarding-next" />} header={header}>
        <Title k="onboarding.step2.title" />
        <SignStepList>
          <SignStepRow mark="done" n="01" sub={ellipsify(account.address)} subKind="data" subTestID="wallet-account" title={t('onboarding.wallet.row_connected')} />
          <SignStepRow mark="done" n="02" title={t('onboarding.wallet.row_signed')} />
          <SgtRow signedIn />
        </SignStepList>
      </OnboardingFrame>
    )
  }

  return (
    <OnboardingFrame
      footer={
        <View style={{ alignItems: 'center' }}>
          <Button label={t('onboarding.skip_now')} onPress={onNext} testID="onboarding-skip" variant="text" />
        </View>
      }
      header={header}
    >
      <Title k="onboarding.step2.title" />
      <Text style={{ marginTop: space[3] }} tone="inkMuted" variant="bodySm">{t('onboarding.step2.desc')}</Text>
      <View style={{ marginTop: space[6] }}>
        <WalletConnectButton button={<Button label={t('wallet.connect')} onPress={() => void connect()} testID="wallet-connect" />} />
      </View>
      <Text style={{ marginTop: space[4] }} tone="inkMuted" variant="bodySm">{t('onboarding.wallet.no_wallet')}</Text>
    </OnboardingFrame>
  )
}
