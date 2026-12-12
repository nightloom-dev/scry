import type { TxBundle } from '@scry/shared'
import { Linking, Pressable, Text } from 'react-native'

import { isPendingOutcome, type Outcome } from '@/features/wallet/util/sign-bundle'
import { explorerAddressUrl, explorerTxUrl } from '@/lib/explorer'
import { t } from '@/lib/i18n'

type Sign = { data?: Outcome & { signatures: string[] }; variables?: TxBundle }

/** Для `*.pending` (A-60): ссылка на первую известную подпись, без подписей — на адрес кошелька; кластер — из отправленного bundle. */
export function PendingExplorerLink({ sign, address }: { sign: Sign; address?: string }) {
  const cluster = sign.variables?.cluster
  if (!sign.data || !cluster || !isPendingOutcome(sign.data)) return null
  const sig = sign.data.signatures[0]
  const href = sig ? explorerTxUrl(sig, cluster) : address ? explorerAddressUrl(address, cluster) : null
  if (!href) return null
  return (
    <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(href)} testID="pending-explorer">
      <Text className="text-foreground underline">{t('wallet.open_explorer')}</Text>
    </Pressable>
  )
}
