import { useQuery } from '@tanstack/react-query'
import { Linking, View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { useHasSgt } from '@/features/wallet/data-access/use-has-sgt'
import { api } from '@/lib/api/secure-store'
import { t } from '@/lib/i18n'
import { OutlineBadge } from '@/lib/ui/badge'
import { Button } from '@/lib/ui/button'
import { Bone } from '@/lib/ui/skeleton'
import { Text } from '@/lib/ui/text'
import { space } from '@/lib/ui/tokens'
import { STAKE_URL, formatSkr } from '../util/skr-status'
import { Section } from './rows'

const Stat = ({ label, value, testID }: { label: string; value: string | null; testID?: string }) => (
  <View style={{ flex: 1, gap: space[1] }}>
    <Text tone="inkFaint" variant="label">{label}</Text>
    {value === null ? (
      <View accessibilityLabel={t('ui.loading')} accessible style={{ height: 26, justifyContent: 'center' }}><Bone h={18} w={72} /></View>
    ) : (
      <Text style={{ fontSize: 20, lineHeight: 26 }} testID={testID} variant="data">{value}</Text>
    )}
  </View>
)

/** Profile: the SGT badge (SGT_QUERY_KEY / hasSgt), the SKR balance and the tier from skrStatus (JWT), and a staking link. The link is always visible when a wallet is connected. */
export function SkrStatus() {
  const { account } = useWalletSession()
  const q = useQuery({ queryKey: ['skr-status', account?.address], queryFn: () => api('skrStatus'), enabled: !!account })
  const sgt = useHasSgt()
  if (!account) return null
  return (
    <Section
      right={sgt.data ? <OutlineBadge borderTone="lineStrong"><Text variant="label">{t('settings.sgt_badge')}</Text></OutlineBadge> : null}
      testID="skr-status"
      title={t('settings.profile')}
    >
      <View style={{ flexDirection: 'row', gap: space[2], marginTop: space[1] }}>
        <Stat label={t('settings.skr_balance')} testID="skr-balance" value={q.data ? formatSkr(q.data.balance, q.data.decimals) : q.isPending ? null : '—'} />
        <Stat label={t('settings.tier')} value={q.data ? t(`settings.tier.${q.data.tier}`) : q.isPending ? null : '—'} />
      </View>
      <Button label={t('skr.stake')} onPress={() => void Linking.openURL(STAKE_URL)} variant="text" />
    </Section>
  )
}
