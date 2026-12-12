import type { WalletAvailability } from '@solana-mobile/seeker-connect-react-native'

export type WalletPath = 'seeker' | 'mwa'

/** ADR-0012: рецепт Solana Mobile «Detecting Seeker Users». Только UI; доверие — SGT на сервере. */
export const isSeekerModel = (model: unknown) => model === 'Seeker'

/** Seeker с доступным кошельком -> Seeker Connect, иначе MWA (эмулятор и прочие устройства). */
export const chooseWalletPath = (model: unknown, availability: WalletAvailability): WalletPath =>
  isSeekerModel(model) && availability !== 'none' ? 'seeker' : 'mwa'
