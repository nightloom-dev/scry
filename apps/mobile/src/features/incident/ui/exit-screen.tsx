import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useEffect } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'

import { useNet } from '@/features/cluster/data-access/use-net'
import { BundlePreview } from '@/features/guard/ui/bundle-preview'
import { useSignLocks } from '@/features/wallet/data-access/use-sign-lock'
import { useSignBundle } from '@/features/wallet/data-access/use-sign-bundle'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { ConfirmRetry } from '@/features/wallet/ui/confirm-retry'
import { SignErrorText } from '@/features/wallet/ui/sign-error-text'
import { PendingExplorerLink } from '@/features/wallet/ui/pending-explorer-link'
import { outcomeKey } from '@/features/wallet/util/sign-bundle'
import { CoinGeckoAttribution } from '@/lib/attribution'
import { api } from '@/lib/api/secure-store'
import { t } from '@/lib/i18n'
import { refreshGuards } from '@/lib/refresh-guards'
import { exitErrorKey, exitIncidentBody, exitLockIds, parseExitParams } from '../util/exit'

/**
 * §4.10 п.5: exit/prepare -> превью (expectedOutUsd) -> подтверждение -> useSignBundle (подпись + txConfirm) -> incident/[id].
 * Подписи без нажатия нет; prepare не повторяется сам (retry: false), только кнопкой.
 */
export function ExitScreen({ incident, pct }: { incident?: string | string[]; pct?: string | string[] }) {
  const parsed = parseExitParams(incident, pct)
  const net = useNet()
  const { account, busy: connecting, connect } = useWalletSession()
  const wallet = account?.address
  const router = useRouter()
  const sign = useSignBundle()
  const qc = useQueryClient()
  const refresh = () => refreshGuards(qc)
  const prep = useQuery({
    enabled: !!parsed && !!wallet,
    queryKey: ['exit-prepare', parsed?.incidentId, parsed?.pct, net, wallet],
    queryFn: () => api('exitPrepare', { body: exitIncidentBody(parsed!.incidentId, parsed!.pct, net, wallet!) }),
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  // Замок на выход: после неясного итога и ухода с экрана повтор запрещён до LOCK_TTL_MS (A-60).
  const lockIds = parsed ? exitLockIds(parsed.incidentId) : []
  const { locks, net: lockNet, begin } = useSignLocks(lockIds, sign)
  const lock = Object.values(locks).find(Boolean)
  const done = !!sign.data && outcomeKey(sign.data, 'guard') === 'guard.done'
  const incidentId = parsed?.incidentId
  useEffect(() => {
    if (done && incidentId) router.replace({ pathname: '/incident/[id]', params: { id: incidentId } })
  }, [done, incidentId, router])

  if (!parsed) return <Text className="text-foreground">{t('exit.invalid')}</Text>
  if (!wallet) {
    return (
      <WalletConnectButton
        button={
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: connecting }} className="items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white" disabled={connecting} onPress={() => void connect()}>
            <Text className="font-bold text-white dark:text-black">{t('wallet.connect')}</Text>
          </Pressable>
        }
      />
    )
  }
  return (
    <View className="gap-4">
      <Text className="text-lg font-semibold text-foreground">{t('exit.subtitle', { pct: parsed.pct })}</Text>
      {prep.isFetching ? <ActivityIndicator accessibilityLabel={t('exit.preparing')} /> : null}
      {prep.isError ? (
        <View className="gap-2">
          <Text className="text-foreground">{t(exitErrorKey(prep.error))}</Text>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: prep.isFetching }} className="items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white" disabled={prep.isFetching} onPress={() => void prep.refetch()}>
            <Text className="font-bold text-white dark:text-black">{t('exit.retry')}</Text>
          </Pressable>
        </View>
      ) : null}
      {prep.data && !sign.data ? (
        <BundlePreview busy={sign.isPending || !!lock} onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))} onConfirm={() => { if (!lock) { begin(); sign.mutate(prep.data.bundle, { onSigned: refresh, onRetried: refresh }) } }} p={{ kind: 'exit', snapshot: {}, ...prep.data }} />
      ) : null}
      {sign.isPending ? <Text className="text-muted">{t('trade.signing')}</Text> : null}
      {lock && !sign.isPending && !sign.data ? (
        <View className="gap-2">
          <Text className="text-foreground">{t('guard.pending')}</Text>
          <PendingExplorerLink address={wallet} lock={{ ...lock, cluster: lockNet }} />
        </View>
      ) : null}
      {sign.isError ? <SignErrorText error={sign.error} /> : null}
      {sign.data ? (
        <View className="gap-2">
          <Text className="text-foreground">{t(outcomeKey(sign.data, 'guard'))}</Text>
          <ConfirmRetry prefix="guard" sign={sign} />
          <PendingExplorerLink address={wallet} sign={sign} />
          <Pressable accessibilityRole="button" onPress={() => router.replace({ pathname: '/incident/[id]', params: { id: parsed.incidentId } })}>
            <Text className="text-foreground">{t('exit.open_incident')}</Text>
          </Pressable>
        </View>
      ) : null}
      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
