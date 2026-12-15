import { Tabs } from 'expo-router/js-tabs'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { t } from '@/lib/i18n'
import { TabBar } from '@/lib/ui/tab-bar'

const TABS = ['scan', 'shields', 'discover', 'history', 'settings']

export default function TabsLayout() {
  const { backgroundColor } = useTheme()

  return (
    <Tabs
      screenOptions={{
        // Every tab draws its own PageHeader.
        headerShown: false,
        sceneStyle: { backgroundColor },
      }}
      tabBar={(props) => <TabBar {...props} />}
    >
      {TABS.map((name) => (
        <Tabs.Screen key={name} name={name} options={{ title: t(`screen.${name}.title`) }} />
      ))}
    </Tabs>
  )
}
