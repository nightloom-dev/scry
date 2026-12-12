import * as SystemUI from 'expo-system-ui'
import { useEffect } from 'react'
import { Uniwind } from 'uniwind'

import { color } from '@/lib/ui/tokens'

// ADR-0021: тема только тёмная; переключателя нет.
Uniwind.setTheme('dark')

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
