import { Stack, useRouter, type Href } from 'expo-router'
import { Button } from 'heroui-native/button'
import { useToast } from 'heroui-native/toast'
import { useState } from 'react'
import { Text, TextInput, View } from 'react-native'

import { markOnboardingDone } from '@/features/onboarding/data-access/onboarding-flag'
import { entityHref, nextHref, type Step } from '@/features/onboarding/util/onboarding'
import { PermissionsList } from '@/features/onboarding/ui/permissions-list'
import { SettingsWallet } from '@/features/wallet/ui/settings-wallet'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { ShellUiPageHeader } from '@/features/shell/ui/shell-ui-page-header'
import { t } from '@/lib/i18n'
import { ScryNative } from '../../../../modules/scry-native'

export function OnboardingScreen({ step }: { step: Step }) {
  const router = useRouter()
  const [text, setText] = useState('')
  const [invalid, setInvalid] = useState(false)
  const { toast } = useToast()
  const go = (href: string) => {
    markOnboardingDone()
    router.push(href as Href)
  }
  const testCall = () =>
    ScryNative.alarm.test().catch(() => toast.show({ label: t('onboarding.test_call_failed'), variant: 'danger' }))
  const next = () => {
    const href = nextHref(step)
    if (step === '3') markOnboardingDone()
    router.replace(href as Href)
  }

  const open = () => {
    const href = entityHref(text)
    setInvalid(!href)
    if (href) go(href)
  }

  return (
    <ShellUiPage contentClassName="pt-4">
      <Stack.Screen options={{ title: t('screen.onboarding.title'), headerBackVisible: false }} />
      <ShellUiPageHeader title={t(`onboarding.step${step}.title`)} description={t(`onboarding.step${step}.desc`)} />
      {step === '1' ? (
        <View className="gap-3">
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            className="rounded-xl border border-neutral-300 px-3 py-2 text-neutral-900 dark:border-neutral-700 dark:text-white"
            placeholder={t('onboarding.entity.label')}
            testID="onboarding-entity"
            value={text}
            onChangeText={setText}
            onSubmitEditing={open}
          />
          {invalid ? <Text className="text-danger">{t('onboarding.entity.invalid')}</Text> : null}
          <Button testID="onboarding-open-xray" onPress={open}>{t('onboarding.entity.open')}</Button>
          <Button testID="onboarding-sandbox" variant="secondary" onPress={() => go('/sandbox')}>{t('onboarding.sandbox')}</Button>
          <Button testID="onboarding-judge" variant="secondary" onPress={() => go('/drill')}>{t('onboarding.judge')}</Button>
        </View>
      ) : null}
      {step === '2' ? <SettingsWallet /> : null}
      {step === '3' ? (
        <View className="gap-4">
          <PermissionsList />
          <Button testID="onboarding-test-call" variant="secondary" onPress={() => void testCall()}>
            {t('onboarding.test_call')}
          </Button>
        </View>
      ) : null}
      <View className="gap-2">
        <Button testID="onboarding-next" onPress={next}>{t(step === '3' ? 'onboarding.done' : 'onboarding.continue')}</Button>
        {step !== '3' ? (
          <Button testID="onboarding-skip" variant="ghost" onPress={next}>{t('onboarding.skip')}</Button>
        ) : null}
      </View>
    </ShellUiPage>
  )
}
