import { appStorage } from '@/lib/storage'

const KEY = 'scry:onboarding-done'

export const isOnboardingDone = () => appStorage.getBoolean(KEY) === true
export const markOnboardingDone = () => appStorage.set(KEY, true)

const ASSISTANT_KEY = 'scry:assistant-assigned'
export const wasAssistantAssigned = () => appStorage.getBoolean(ASSISTANT_KEY) === true
export const markAssistantAssigned = () => appStorage.set(ASSISTANT_KEY, true)

const RED_PHONE_KEY = 'scry:red-phone-sheet-seen'
export const redPhoneSheetSeen = () => appStorage.getBoolean(RED_PHONE_KEY) === true
export const markRedPhoneSheetSeen = () => appStorage.set(RED_PHONE_KEY, true)
