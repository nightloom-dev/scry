import { Stack, useRouter, type Href } from 'expo-router'

import { markOnboardingDone } from '@/features/onboarding/data-access/onboarding-flag'
import { StepPermissions } from '@/features/onboarding/ui/step-permissions'
import { StepWallet } from '@/features/onboarding/ui/step-wallet'
import { StepWelcome } from '@/features/onboarding/ui/step-welcome'
import { nextHref, type Step } from '@/features/onboarding/util/onboarding'

/** Онбординг §4.12, дизайн v2: шаг 1 — ценность, 2 — кошелёк, 3 — права. Системной шапки нет: каркас рисуют шаги. */
export function OnboardingScreen({ step }: { step: Step }) {
  const router = useRouter()
  const next = () => {
    if (step === '3') markOnboardingDone()
    router.replace(nextHref(step) as Href)
  }
  return (
    <>
      <Stack.Screen options={{ gestureEnabled: false, headerShown: false }} />
      {step === '1' ? <StepWelcome onNext={next} /> : step === '2' ? <StepWallet onNext={next} /> : <StepPermissions onFinish={next} />}
    </>
  )
}
