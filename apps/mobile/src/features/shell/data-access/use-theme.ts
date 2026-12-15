import * as SystemUI from 'expo-system-ui'
import { useEffect } from 'react'
import { Appearance } from 'react-native'

import { color } from '@/lib/ui/tokens'

// ADR-0021: dark theme only. The sheet (OverlayActivity) has no expo-system-ui: without this call, on a light
// system Alert, TextInput and Appearance.getColorScheme() would turn light there.
Appearance.setColorScheme('dark')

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
