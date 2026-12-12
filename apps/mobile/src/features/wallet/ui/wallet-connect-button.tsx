import { SeekerConnectButton } from '@solana-mobile/seeker-connect-react-native'
import type { ReactNode } from 'react'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'

/**
 * §4.7: на Seeker без аккаунта — нативная «Sign in with Seeker» (ADR-0012), иначе переданная обычная кнопка.
 * RN не измеряет натив-вью, поэтому высота 56 из дизайна обязательна.
 */
export function WalletConnectButton({ button }: { button: ReactNode }) {
  const { account, busy, connect, path } = useWalletSession()
  if (path !== 'seeker' || account) return button
  return <SeekerConnectButton enabled={!busy} style={{ height: 56, width: '100%' }} testID="wallet-connect" variant="sign-in" onPress={() => void connect()} />
}
