import Ionicons from '@expo/vector-icons/Ionicons'
import { Tabs } from 'expo-router/js-tabs'
import type { ComponentProps } from 'react'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { NetworkBadge } from '@/features/shell/ui/network-badge'
import { t } from '@/lib/i18n'

type IconName = ComponentProps<typeof Ionicons>['name']

const TABS: { icon: IconName; name: string }[] = [
  { icon: 'shield-checkmark', name: 'shields' },
  { icon: 'compass', name: 'discover' },
  { icon: 'time', name: 'history' },
  { icon: 'settings', name: 'settings' },
]

export default function TabsLayout() {
  const { backgroundColor, isDark, mutedColor, navigationHeaderOptions, tintColor } = useTheme()

  return (
    <Tabs
      screenOptions={{
        ...navigationHeaderOptions,
        headerRight: () => <NetworkBadge />,
        sceneStyle: { backgroundColor },
        tabBarActiveTintColor: tintColor,
        tabBarHideOnKeyboard: true,
        tabBarInactiveTintColor: mutedColor,
        tabBarStyle: { backgroundColor, borderTopColor: isDark ? '#1F2937' : '#E5E7EB' },
      }}
    >
      {TABS.map(({ icon, name }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            tabBarIcon: ({ color, focused, size }) => (
              <Ionicons color={color as string} name={(focused ? icon : `${icon}-outline`) as IconName} size={size} />
            ),
            title: t(`screen.${name}.title`),
          }}
        />
      ))}
    </Tabs>
  )
}
