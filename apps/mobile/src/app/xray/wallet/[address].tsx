import { useLocalSearchParams } from 'expo-router'

import { XrayScreen } from '@/features/shell/ui/xray-screen'
import { XrayWalletCard } from '@/features/xray/ui/wallet-card'

/** Полный X-Ray кошелька (XRayWallet). */
export default function Screen() {
  const { address, token, postTs } = useLocalSearchParams<{ address: string; token?: string; postTs?: string }>()
  return (
    <XrayScreen scan={{ kind: 'wallet', id: address }}>
      <XrayWalletCard address={address} postTimes={postTs ? [postTs] : undefined} token={token} />
    </XrayScreen>
  )
}
