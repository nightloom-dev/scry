import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useEffect } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'

import { useNet } from '@/features/cluster/data-access/use-net'
import { BundlePreview } from '@/features/guard/ui/bundle-preview'
import { useSignBundle } from '@/features/wallet/data-access/use-sign-bundle'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { formatError } from '@/features/wallet/util/format-error'
import { isWalletCanceled } from '@/features/wallet/util/is-wallet-canceled'
import { isSignDeclined, outcomeKey } from '@/features/wallet/util/sign-bundle'
import { CoinGeckoAttribution } from '@/lib/attribution'
import { api } from '@/lib/api/secure-store'
import { t } from '@/lib/i18n'
import { exitIncidentBody, parseExitParams } from '../util/exit'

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
  const declined = sign.isError && isSignDeclined(sign.error)
  const failed = sign.isError && !isWalletCanceled(sign.error) && !declined
  return (
    <View className="gap-4">
      <Text className="text-lg font-semibold text-foreground">{t('exit.subtitle', { pct: parsed.pct })}</Text>
      {prep.isFetching ? <ActivityIndicator accessibilityLabel={t('exit.preparing')} /> : null}
      {prep.isError ? (
        <View className="gap-2">
          <Text className="text-foreground">{t('exit.error')}</Text>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: prep.isFetching }} className="items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white" disabled={prep.isFetching} onPress={() => void prep.refetch()}>
            <Text className="font-bold text-white dark:text-black">{t('exit.retry')}</Text>
          </Pressable>
        </View>
      ) : null}
      {prep.data && !sign.data ? (
        <BundlePreview busy={sign.isPending} onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))} onConfirm={() => sign.mutate(prep.data.bundle)} p={{ kind: 'exit', snapshot: {}, ...prep.data }} />
      ) : null}
      {sign.isPending ? <Text className="text-muted">{t('trade.signing')}</Text> : null}
      {declined ? <Text className="text-muted">{t('trade.declined')}</Text> : null}
      {failed ? <Text className="text-red-700 dark:text-red-400">{t('trade.failed_msg', { msg: formatError(sign.error) })}</Text> : null}
      {sign.data ? (
        <View className="gap-2">
          <Text className="text-foreground">{t(outcomeKey(sign.data, 'guard'))}</Text>
          <Pressable accessibilityRole="button" onPress={() => router.replace({ pathname: '/incident/[id]', params: { id: parsed.incidentId } })}>
            <Text className="text-foreground">{t('exit.open_incident')}</Text>
          </Pressable>
        </View>
      ) : null}
      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
