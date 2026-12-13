import * as SystemUI from 'expo-system-ui'
import { useEffect } from 'react'
import { Appearance } from 'react-native'

import { color } from '@/lib/ui/tokens'

// ADR-0021: тема только тёмная. Шторка (OverlayActivity) без expo-system-ui: без этого вызова в светлой
// системе Alert, TextInput и Appearance.getColorScheme() в ней станут светлыми.
Appearance.setColorScheme('dark')

// ADR-0021: тема только тёмная; переключателя нет.

const theme = {
  backgroundColor: color.bg000,
  foregroundColor: color.ink,
  iconColor: { default: color.inkFaint, selected: color.ink },
  isDark: true,
  mutedColor: color.inkFaint,
  navigationHeaderOptions: {
    headerShadowVisible: false,
    headerStyle: { backgroundColor: color.bg000 },
    headerTitleAlign: 'left',
    headerTintColor: color.ink,
    headerTitleStyle: { color: color.ink },
  },
  tintColor: color.ink,
} as const

export function useTheme() {
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(theme.backgroundColor).catch(() => undefined)
  }, [])
  return theme
}
