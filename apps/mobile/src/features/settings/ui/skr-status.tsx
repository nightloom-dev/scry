import { useQuery } from '@tanstack/react-query'
import { Linking, View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { SGT_QUERY_KEY } from '@/features/wallet/data-access/sgt-query'
import { hasSgt } from '@/features/xray/util/radar'
import { api, secureTokenStore } from '@/lib/api/secure-store'
import { t } from '@/lib/i18n'
import { OutlineBadge } from '@/lib/ui/badge'
import { Button } from '@/lib/ui/button'
import { Text } from '@/lib/ui/text'
import { space } from '@/lib/ui/tokens'
import { STAKE_URL, formatSkr } from '../util/skr-status'
import { Section } from './rows'

const Stat = ({ label, value, testID }: { label: string; value: string; testID?: string }) => (
  <View style={{ flex: 1, gap: space[1] }}>
    <Text tone="inkFaint" variant="label">{label}</Text>
    <Text style={{ fontSize: 20, lineHeight: 26 }} testID={testID} variant="data">{value}</Text>
  </View>
)

/** Профиль §9.5: плашка SGT (SGT_QUERY_KEY / hasSgt), баланс SKR и тариф из skrStatus (JWT), ссылка на стейк. Ссылка видна при подключённом кошельке всегда. */
export function SkrStatus() {
  const { account } = useWalletSession()
  const q = useQuery({ queryKey: ['skr-status', account?.address], queryFn: () => api('skrStatus'), enabled: !!account })
  const sgt = useQuery({ queryKey: SGT_QUERY_KEY, queryFn: () => hasSgt(secureTokenStore) })
  if (!account) return null
  return (
    <Section
      right={sgt.data ? <OutlineBadge borderTone="lineStrong"><Text variant="label">{t('settings.sgt_badge')}</Text></OutlineBadge> : null}
      testID="skr-status"
      title={t('settings.profile')}
    >
      <View style={{ flexDirection: 'row', gap: space[2], marginTop: space[1] }}>
        <Stat label={t('settings.skr_balance')} testID="skr-balance" value={q.data ? formatSkr(q.data.balance, q.data.decimals) : '—'} />
        <Stat label={t('settings.tier')} value={q.data ? t(`settings.tier.${q.data.tier}`) : '—'} />
      </View>
      <Button label={t('skr.stake')} onPress={() => void Linking.openURL(STAKE_URL)} variant="text" />
    </Section>
  )
}
