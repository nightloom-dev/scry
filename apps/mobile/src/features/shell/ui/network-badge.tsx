import { View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { t } from '@/lib/i18n'
import { OutlineBadge } from '@/lib/ui/badge'
import { Text } from '@/lib/ui/text'

/** Плашка DEVNET в шапке (§3.4, Components.dc.html); на mainnet не показывается. */
export function NetworkBadge() {
  const { cluster } = useAppCluster()
  if (cluster.id !== 'solana:devnet') return null
  return (
    <View accessibilityLabel={t('network.devnet_badge')} style={{ marginRight: 12 }}>
      <DevnetBadge />
    </View>
  )
}

export function DevnetBadge() {
  return (
    <OutlineBadge borderTone="lineStrong">
      <Text variant="label">{t('network.devnet_badge')}</Text>
    </OutlineBadge>
  )
}
