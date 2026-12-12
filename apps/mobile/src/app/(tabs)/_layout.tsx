import { Tabs } from 'expo-router/js-tabs'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { NetworkBadge } from '@/features/shell/ui/network-badge'
import { t } from '@/lib/i18n'
import { TabBar } from '@/lib/ui/tab-bar'

const TABS = ['shields', 'discover', 'history', 'settings']

export default function TabsLayout() {
  const { backgroundColor, navigationHeaderOptions } = useTheme()

  return (
    <Tabs
      screenOptions={{
        ...navigationHeaderOptions,
        headerRight: () => <NetworkBadge />,
        sceneStyle: { backgroundColor },
      }}
      tabBar={(props) => <TabBar {...props} />}
    >
      {TABS.map((name) => (
        <Tabs.Screen key={name} name={name} options={{ title: t(`screen.${name}.title`), ...(name === 'settings' ? { headerShown: false } : {}) }} />
      ))}
    </Tabs>
  )
}
