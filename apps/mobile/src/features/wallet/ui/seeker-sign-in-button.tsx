import { SeekerConnectButton } from '@solana-mobile/seeker-connect-react-native'

/** Нативная «Sign in with Seeker» (ADR-0012); RN не измеряет натив-вью, поэтому высота 56 из дизайна обязательна. */
export function SeekerSignInButton({ busy, onPress }: { busy: boolean; onPress: () => void }) {
  return <SeekerConnectButton enabled={!busy} style={{ height: 56, width: '100%' }} testID="wallet-connect" variant="sign-in" onPress={onPress} />
}
