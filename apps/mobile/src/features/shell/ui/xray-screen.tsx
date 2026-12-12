import { Stack, useRouter } from 'expo-router'
import type { ReactNode } from 'react'
import { ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { t } from '@/lib/i18n'
import { BackHeader } from '@/lib/ui/page-header'
import { color, space } from '@/lib/ui/tokens'
import { NetworkBadge } from './network-badge'

/** Страница полного X-Ray (токен, кошелёк, тикер, RWA): своя шапка «назад · X-RAY» вместо системной, плашка DEVNET справа; контент растягивается (кнопка внизу — `marginTop: 'auto'`). */
export function XrayScreen({ children }: { children: ReactNode }) {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  return (
    <View style={{ backgroundColor: color.bg000, flex: 1, paddingTop: insets.top }}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom + space[6], paddingHorizontal: space[6] }} keyboardShouldPersistTaps="handled">
        <View style={{ marginHorizontal: -space[3] }}>
          <BackHeader label={t('xray.title')} onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))} testID="xray-header" />
          <View style={{ position: 'absolute', right: space[3], top: 0, bottom: 0, justifyContent: 'center' }}>
            <NetworkBadge />
          </View>
        </View>
        <View style={{ flexGrow: 1, marginTop: space[2] }}>{children}</View>
      </ScrollView>
    </View>
  )
}
