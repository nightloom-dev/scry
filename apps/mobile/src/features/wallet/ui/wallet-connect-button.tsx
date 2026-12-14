import { SeekerConnectButton } from '@solana-mobile/seeker-connect-react-native'
import type { ReactNode } from 'react'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'

/**
 * On Seeker without an account: the native "Sign in with Seeker" button (ADR-0012); otherwise the regular button passed in.
 * RN does not measure the native view, so the explicit height of 56 is required.
 */
export function WalletConnectButton({ button }: { button: ReactNode }) {
  const { account, busy, connect, path } = useWalletSession()
  if (path !== 'seeker' || account) return button
  return <SeekerConnectButton enabled={!busy} style={{ height: 56, width: '100%' }} testID="wallet-connect" variant="sign-in" onPress={() => void connect()} />
}
