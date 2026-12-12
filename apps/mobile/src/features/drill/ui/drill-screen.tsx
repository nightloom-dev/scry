import type { DrillSetupResponse } from '@scry/shared'
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { useNet } from '@/features/cluster/data-access/use-net'
import { explorerTxUrl } from '@/features/incident/util/incident'
import { TradeCard } from '@/features/trade/ui/trade-card'
import { SeekerSignInButton } from '@/features/wallet/ui/seeker-sign-in-button'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { formatError } from '@/features/wallet/util/format-error'
import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { t } from '@/lib/i18n'
import { useDrillSetup, useDrillStart, useDrillStatus } from '../data-access/use-drill'
import { DRILL_CLUSTER, isDone, isPollTimeout, savedLine } from '../util/drill'

const btn = 'items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white'
const btnText = 'font-bold text-white dark:text-black'

function Running({ setup }: { setup: DrillSetupResponse }) {
  const { data, error } = useDrillStatus(setup)
  if (isPollTimeout(error)) return <Text className="text-red-700 dark:text-red-400">{t('drill.error', { msg: t('drill.timeout') })}</Text>
  if (!data) return <ActivityIndicator accessibilityLabel={t('drill.status.running')} />
  const saved = savedLine(data)
  return (
    <View className="gap-3">
      <Text accessibilityLiveRegion="polite" className="text-lg font-semibold text-foreground">{t(`drill.status.${data.status}`)}</Text>
      {data.timeline.map((e) => <Text className="text-foreground" key={`${e.t}${e.kind}`}>{`T+${e.t}s · ${t(e.text)}`}</Text>)}
      {isDone(data) ? (
        <View className="gap-2">
          <Pressable accessibilityRole="link" testID="drill-explorer" onPress={() => void Linking.openURL(explorerTxUrl(data.executionTx, DRILL_CLUSTER))}>
            <Text className="text-blue-600 underline dark:text-blue-400">{t('incident.explorer')}</Text>
          </Pressable>
          {saved ? <Text className="text-xl font-extrabold text-foreground">{saved}</Text> : null}
          <View className="flex-row flex-wrap gap-2">
            <ComputedBySCRY />
            <CoinGeckoAttribution variant="badge" />
          </View>
        </View>
      ) : null}
    </View>
  )
}

/** Режим судьи §8.2: setup → Buy + Arm (Guarded Trade) → Start → статус → звонок → Explorer. */
export function DrillScreen() {
  const { account, busy, connect, path } = useWalletSession()
  const setup = useDrillSetup()
  const start = useDrillStart()
  const s = setup.data
  const net = useNet()
  const { setCluster } = useAppCluster()
  return (
    <View className="gap-4">
      {s ? (
        <Text accessibilityRole="summary" className="rounded-xl bg-amber-100 p-3 text-amber-900" testID="drill-banner">
          {t('drill.banner', { date: s.pack.incidentDate.slice(0, 10) })}
        </Text>
      ) : null}
      {net !== 'devnet' ? (
        <Pressable accessibilityRole="button" className={btn} testID="drill-switch-devnet" onPress={() => setCluster('solana:devnet')}>
          <Text className={btnText}>{t('drill.switch_devnet')}</Text>
        </Pressable>
      ) : !account && path === 'seeker' ? (
        <SeekerSignInButton busy={busy} onPress={() => void connect()} />
      ) : !account ? (
        <Pressable accessibilityRole="button" className={btn} disabled={busy} onPress={() => void connect()}>
          <Text className={btnText}>{t('wallet.connect')}</Text>
        </Pressable>
      ) : !s ? (
        <Pressable accessibilityLabel={t('drill.btn.setup')} accessibilityRole="button" className={btn} disabled={setup.isPending} testID="drill-setup" onPress={() => setup.mutate(account.address)}>
          {setup.isPending ? <ActivityIndicator /> : <Text className={btnText}>{t('drill.btn.setup')}</Text>}
        </Pressable>
      ) : (
        <>
          <Text className="text-muted">{t('drill.pack', { title: s.pack.title })}</Text>
          {!start.isSuccess ? <TradeCard guardSupported mint={s.mint} /> : null}
          {!start.isSuccess ? (
            <Pressable accessibilityLabel={t('drill.btn.start')} accessibilityRole="button" className={btn} disabled={start.isPending} testID="drill-start" onPress={() => start.mutate(s.drillId)}>
              {start.isPending ? <ActivityIndicator /> : <Text className={btnText}>{t('drill.btn.start')}</Text>}
            </Pressable>
          ) : null}
          {start.isSuccess ? <Running setup={s} /> : null}
        </>
      )}
      {setup.isError || start.isError ? <Text className="text-red-700 dark:text-red-400">{t('drill.error', { msg: formatError(setup.error ?? start.error) })}</Text> : null}
    </View>
  )
}
