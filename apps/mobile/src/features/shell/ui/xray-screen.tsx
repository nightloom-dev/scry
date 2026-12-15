import { Stack } from 'expo-router'
import type { ReactNode } from 'react'
import { View } from 'react-native'

import { t } from '@/lib/i18n'
import { useRecordScan, type RecentScan } from '@/lib/recent-scans'
import { Screen } from '@/lib/ui/screen'
import { space } from '@/lib/ui/tokens'
import { NetworkBadge } from './network-badge'

/** Full X-Ray page (token, wallet, ticker, RWA): "back · X-RAY" and a DEVNET badge on the right; content stretches (the bottom button uses `marginTop: 'auto'`). */
export function XrayScreen({ children, scan }: { children: ReactNode; scan: Omit<RecentScan, 'at'> }) {
  useRecordScan(scan)
  return (
    <Screen back={t('xray.title')} right={<View style={{ alignItems: 'flex-end', height: 48, justifyContent: 'center', minWidth: 48 }}><NetworkBadge style={{}} /></View>} testID="xray">
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexGrow: 1, marginTop: space[2] }}>{children}</View>
    </Screen>
  )
}
