import { Text, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { t } from '@/lib/i18n'

/** Плашка DEVNET в шапке (§3.4); на mainnet не показывается. */
export function NetworkBadge() {
  const { cluster } = useAppCluster()
  if (cluster.id !== 'solana:devnet') return null
  return (
    <View accessibilityLabel={t('network.devnet_badge')} className="mr-3 rounded-md bg-amber-500 px-2 py-0.5">
      <Text className="text-xs font-bold text-black">{t('network.devnet_badge')}</Text>
    </View>
  )
}
