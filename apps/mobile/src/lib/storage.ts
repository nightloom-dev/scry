import { createMMKV } from 'react-native-mmkv'

/** The app's only MMKV instance (id `mobile`): cluster, onboarding, pins, receipts. */
export const appStorage = createMMKV({ id: 'mobile' })
