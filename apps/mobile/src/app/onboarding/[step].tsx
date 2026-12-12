import { useLocalSearchParams } from 'expo-router'

import { OnboardingScreen } from '@/features/onboarding/ui/onboarding-screen'
import { parseStep } from '@/features/onboarding/util/onboarding'

export default function Screen() {
  const { step } = useLocalSearchParams<{ step: string }>()
  return <OnboardingScreen step={parseStep(step)} />
}
