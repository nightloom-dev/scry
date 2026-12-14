import type { WalletAvailability } from '@solana-mobile/seeker-connect-react-native'

export type WalletPath = 'seeker' | 'mwa'

/** ADR-0012: the Solana Mobile "Detecting Seeker Users" recipe. UI only; trust comes from the SGT on the server. */
export const isSeekerModel = (model: unknown) => model === 'Seeker'

/** A Seeker with an available wallet uses Seeker Connect, anything else (emulator, other devices) uses MWA. */
export const chooseWalletPath = (model: unknown, availability: WalletAvailability): WalletPath =>
  isSeekerModel(model) && availability !== 'none' ? 'seeker' : 'mwa'
