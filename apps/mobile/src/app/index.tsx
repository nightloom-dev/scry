import { Redirect, type Href } from 'expo-router'

import { isOnboardingDone } from '@/features/onboarding/data-access/onboarding-flag'
import { initialHref } from '@/features/onboarding/util/onboarding'

export default function Index() {
  return <Redirect href={initialHref(isOnboardingDone()) as Href} />
}
