import type { TxBundle } from '@scry/shared'
import { Linking, Pressable } from 'react-native'

import { isPendingOutcome, type Outcome } from '@/features/wallet/util/sign-bundle'
import { explorerAddressUrl, explorerTxUrl } from '@/lib/explorer'
import { t } from '@/lib/i18n'
import { Text } from '@/lib/ui/text'

type Sign = { data?: Outcome & { signatures: string[] }; variables?: TxBundle }

/**
 * For `*.pending`: link to the first known signature, or to the wallet address when there are none; the cluster comes from the sent bundle.
 * `lock` is the live sign lock after the card remounts (the `sign` result is gone): signatures and cluster come from it.
 */
export function PendingExplorerLink({ sign, lock, address }: { sign?: Sign; lock?: { signatures: string[]; cluster: TxBundle['cluster'] }; address?: string }) {
  const src = sign?.data && sign.variables?.cluster && isPendingOutcome(sign.data) ? { signatures: sign.data.signatures, cluster: sign.variables.cluster } : lock
  if (!src) return null
  const { cluster } = src
  const sig = src.signatures[0]
  const href = sig ? explorerTxUrl(sig, cluster) : address ? explorerAddressUrl(address, cluster) : null
  if (!href) return null
  return (
    <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(href)} style={{ alignSelf: 'flex-start', justifyContent: 'center', minHeight: 44 }} testID="pending-explorer">
      <Text style={{ textDecorationLine: 'underline' }} variant="data">{t('wallet.open_explorer')}</Text>
    </Pressable>
  )
}
