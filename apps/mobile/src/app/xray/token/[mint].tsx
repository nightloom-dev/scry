import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { NetworkBadge } from '@/features/shell/ui/network-badge'
import { XrayTokenCard } from '@/features/xray/ui/xray-card'
import { t } from '@/lib/i18n'
import { BackHeader } from '@/lib/ui/page-header'
import { color, space } from '@/lib/ui/tokens'

/** Полный X-Ray токена (TokenCard): своя шапка «назад · X-RAY» вместо системной, плашка DEVNET справа. */
export default function Screen() {
  const { mint } = useLocalSearchParams<{ mint: string }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  return (
    <View style={{ backgroundColor: color.bg000, flex: 1, paddingTop: insets.top }}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + space[6], paddingHorizontal: space[6] }} keyboardShouldPersistTaps="handled">
        <View style={{ marginHorizontal: -space[3] }}>
          <BackHeader label={t('xray.title')} onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))} testID="xray-header" />
          <View style={{ position: 'absolute', right: space[3], top: 0, bottom: 0, justifyContent: 'center' }}>
            <NetworkBadge />
          </View>
        </View>
        <View style={{ marginTop: space[2] }}>
          <XrayTokenCard mint={mint} onOpenToken={(m) => router.push({ pathname: '/xray/token/[mint]', params: { mint: m } })} />
        </View>
      </ScrollView>
    </View>
  )
}
