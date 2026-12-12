import { StatusBar } from 'expo-status-bar'

import { useTheme } from '@/features/shell/data-access/use-theme'

export function ShellUiThemeStatusBar() {
  useTheme()

  return <StatusBar animated style="light" />
}
