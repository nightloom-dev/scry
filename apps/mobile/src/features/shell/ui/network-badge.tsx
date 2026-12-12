import type { StyleProp, ViewStyle } from 'react-native'
import { View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { t } from '@/lib/i18n'
import { DevnetBadge } from '@/lib/ui/badge'
import { space } from '@/lib/ui/tokens'

/** Плашка DEVNET в шапке (§3.4, Components.dc.html); на mainnet не показывается. */
export function NetworkBadge({ style = { marginRight: space[3] } }: { style?: StyleProp<ViewStyle> }) {
  const { cluster } = useAppCluster()
  if (cluster.id !== 'solana:devnet') return null
  return (
    <View accessibilityLabel={t('network.devnet_badge')} style={style}>
      <DevnetBadge />
    </View>
  )
}
