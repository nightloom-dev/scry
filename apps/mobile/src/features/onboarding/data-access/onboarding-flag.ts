import { createMMKV } from 'react-native-mmkv'

import { APP_STORAGE_ID } from '@/features/cluster/data-access/create-cluster-props'

const KEY = 'scry:onboarding-done'
const storage = createMMKV({ id: APP_STORAGE_ID })

export const isOnboardingDone = () => storage.getBoolean(KEY) === true
export const markOnboardingDone = () => storage.set(KEY, true)

const ASSISTANT_KEY = 'scry:assistant-assigned'
export const wasAssistantAssigned = () => storage.getBoolean(ASSISTANT_KEY) === true
export const markAssistantAssigned = () => storage.set(ASSISTANT_KEY, true)
