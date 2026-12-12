import { useQuery } from '@tanstack/react-query'
import { Linking, Pressable, Text, View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { api } from '@/lib/api/secure-store'
import { t } from '@/lib/i18n'
import { STAKE_URL, formatSkr } from '../util/skr-status'

/** §9.5: ликвидный баланс SKR и ссылка на стейк. skrStatus — JWT: без кошелька и при ошибке блока нет. */
export function SkrStatus() {
  const { account } = useWalletSession()
  const q = useQuery({ queryKey: ['skr-status', account?.address], queryFn: () => api('skrStatus'), enabled: !!account })
  if (!account || !q.data) return null
  return (
    <View className="gap-2" testID="skr-status">
      <Text className="text-lg font-semibold text-neutral-900 dark:text-white">{t('skr.title')}</Text>
      <Text className="text-foreground" testID="skr-balance">{t('skr.balance', { amount: formatSkr(q.data.balance, q.data.decimals) })}</Text>
      <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(STAKE_URL)}>
        <Text className="text-foreground underline">{t('skr.stake')}</Text>
      </Pressable>
    </View>
  )
}
