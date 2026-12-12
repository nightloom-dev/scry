import Ionicons from '@expo/vector-icons/Ionicons'
import { Label } from 'heroui-native/label'
import { cn } from 'heroui-native/utils'
import { Pressable, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { netOfClusterId } from '@/features/cluster/util/net-of'
import { t } from '@/lib/i18n'

export function AppClusterSwitcher() {
  const { cluster: activeCluster, clusters, setCluster } = useAppCluster()

  return (
    <View className="gap-3">
      {clusters.map((cluster) => {
        const isActive = activeCluster.id === cluster.id
        const name = t(netOfClusterId(cluster.id) === 'mainnet' ? 'network.mainnet' : 'network.devnet')

        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: isActive }}
            className={cn(
              'w-full flex-row items-center justify-between gap-3 rounded-2xl border px-4 py-3',
              isActive
                ? 'border-blue-500 bg-blue-50 dark:bg-blue-950'
                : 'border-neutral-200 bg-white dark:border-neutral-800 dark:bg-black',
            )}
            key={cluster.id}
            onPress={() => setCluster(cluster.id)}
          >
            <Label
              className={cn(
                'text-base font-semibold',
                isActive ? 'text-blue-700 dark:text-blue-300' : 'text-neutral-900 dark:text-white',
              )}
            >
              {name}
            </Label>
            {isActive ? <Ionicons color="#22C55E" name="checkmark-circle" size={18} /> : null}
          </Pressable>
        )
      })}
    </View>
  )
}
