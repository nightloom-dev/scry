import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { View } from 'react-native'

import { useNet } from '@/features/cluster/data-access/use-net'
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
import { ellipsify, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { refreshGuards } from '@/lib/refresh-guards'
import { Button } from '@/lib/ui/button'
import { Segmented } from '@/lib/ui/controls'
import { FactList, FactRow } from '@/lib/ui/fact-row'
import { Screen } from '@/lib/ui/screen'
import { Bone, SkeletonRegion } from '@/lib/ui/skeleton'
import { Text } from '@/lib/ui/text'
import { color, font, radius, space } from '@/lib/ui/tokens'
import { useIncident } from '../data-access/use-incident'
import { type ExitPct, exitErrorKey, exitIncidentBody, exitLockIds, parseExitParams } from '../util/exit'

/** Exit token: a circle with the first letter, the symbol and the shortened mint from the incident. No data, no row. */
function ExitToken({ incidentId, enabled }: { incidentId: string; enabled: boolean }) {
  const { data, isLoading } = useIncident(incidentId, enabled)
  if (isLoading) {
    return (
      <SkeletonRegion style={{ alignItems: 'center', flexDirection: 'row', gap: space[3], marginTop: space[2] }}>
        <Bone h={40} round w={40} />
        <View style={{ flex: 1, gap: space[1], height: 44, justifyContent: 'center' }}><Bone h={16} w="35%" /><Bone h={14} w="50%" /></View>
      </SkeletonRegion>
    )
  }
  if (!data) return null
  const name = data.symbol ? `$${data.symbol}` : ellipsify(data.mint)
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3], marginTop: space[2] }}>
      <View aria-hidden style={{ alignItems: 'center', backgroundColor: color.bg200, borderColor: color.line, borderRadius: radius.lg, borderWidth: 1, height: 40, justifyContent: 'center', width: 40 }}>
        <Text tone="inkMuted" variant="data">{(data.symbol ?? data.mint).charAt(0).toUpperCase()}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: font.semibold }}>{name}</Text>
        <Text tone="inkMuted" variant="data">{ellipsify(data.mint)}</Text>
      </View>
    </View>
  )
}

/**
 * exit/prepare -> preview (transaction list, expectedOutUsd) -> confirm -> useSignBundle (sign + txConfirm) -> incident/[id].
 * Nothing is signed without a tap; prepare never retries on its own (retry: false), only via the button or a 100%/50% switch.
 */
export function ExitScreen({ incident, pct }: { incident?: string | string[]; pct?: string | string[] }) {
  const parsed = parseExitParams(incident, pct)
  const [selected, setSelected] = useState<ExitPct>(parsed?.pct ?? 100)
  const net = useNet()
  const { account, busy: connecting, connect } = useWalletSession()
  const wallet = account?.address
  const router = useRouter()
  const sign = useSignBundle()
  const qc = useQueryClient()
  const refresh = () => refreshGuards(qc)
  const prep = useQuery({
    enabled: !!parsed && !!wallet,
    queryKey: ['exit-prepare', parsed?.incidentId, selected, net, wallet],
    queryFn: () => api('exitPrepare', { body: exitIncidentBody(parsed!.incidentId, selected, net, wallet!) }),
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  // Exit lock: after an unclear outcome and leaving the screen, a retry is blocked until LOCK_TTL_MS.
  const lockIds = parsed ? exitLockIds(parsed.incidentId) : []
  const { locks, net: lockNet, begin } = useSignLocks(lockIds, sign)
  const lock = Object.values(locks).find(Boolean)
  const done = !!sign.data && outcomeKey(sign.data, 'guard') === 'guard.done'
  const incidentId = parsed?.incidentId
  useEffect(() => {
    if (done && incidentId) router.replace({ pathname: '/incident/[id]', params: { id: incidentId } })
  }, [done, incidentId, router])

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/'))
  if (!parsed) return <Screen back={t('screen.exit.title')}><Text style={{ marginTop: space[6] }} tone="inkMuted" variant="bodySm">{t('exit.invalid')}</Text></Screen>

  const title = (
    <>
      <ExitToken enabled={!!wallet} incidentId={parsed.incidentId} />
      <Text accessibilityRole="header" style={{ marginTop: 20 }} variant="title">{t('exit.title')}</Text>
      <Text style={{ marginTop: space[3] }} tone="inkMuted" variant="bodySm">{t('exit.subtitle', { pct: selected })}</Text>
    </>
  )
  if (!wallet) {
    return (
      <Screen back={t('screen.exit.title')}>
        {title}
        <View style={{ marginTop: 'auto', paddingTop: space[6] }}>
          <WalletConnectButton button={<Button disabled={connecting} label={t('wallet.connect')} onPress={() => void connect()} />} />
        </View>
      </Screen>
    )
  }

  const signing = sign.isPending || !!lock
  const locked = signing || !!sign.data
  const out = prep.data?.expectedOutUsd
  return (
    <Screen back={t('screen.exit.title')}>
      {title}
      <View style={{ marginTop: 20 }}>
        <Segmented
          label={t('exit.how_much')}
          onChange={(v) => { if (!locked) setSelected(v) }}
          options={([100, 50] as const).map((v) => ({ value: v, label: t('exit.option', { pct: v }) }))}
          testID="exit-pct"
          value={selected}
        />
      </View>

      {prep.isFetching && !prep.data ? (
        <SkeletonRegion label={t('exit.preparing')} style={{ marginTop: space[4] }} testID="exit-skeleton">
          <View style={{ borderBottomColor: color.line, borderBottomWidth: 1 }}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', justifyContent: 'space-between', minHeight: i === 2 ? 44 : 48 }}>
                <Bone h={14} w={i === 0 ? 72 : '55%'} />
                {i === 0 ? <Bone h={14} w={64} /> : null}
              </View>
            ))}
          </View>
        </SkeletonRegion>
      ) : null}
      {prep.isError && !prep.isFetching ? (
        <View style={{ gap: space[2], marginTop: space[4] }}>
          <Text tone="danger" variant="bodySm">{t(exitErrorKey(prep.error))}</Text>
          <Button disabled={prep.isFetching} label={t('exit.retry')} onPress={() => void prep.refetch()} variant="secondary" />
        </View>
      ) : null}
      {prep.data ? (
        <View style={{ marginTop: space[4] }}>
          <FactList>
            {out != null ? <FactRow label={t('exit.receive')} value={`≈ ${formatUsd(out)}`} /> : null}
            <FactRow label={t('guard.tx_list')} />
            {prep.data.bundle.transactions.map((x, i) => (
              <View key={`${x.purpose}${i}`} style={{ borderTopColor: color.line, borderTopWidth: 1, paddingVertical: space[3] }}>
                <Text tone="inkMuted" variant="bodySm">{`${i + 1}. ${t(x.description)}`}</Text>
              </View>
            ))}
          </FactList>
        </View>
      ) : null}
      <View style={{ marginTop: space[4] }}>
        <CoinGeckoAttribution variant="footer" />
      </View>

      <View style={{ gap: space[2], marginTop: 'auto', paddingTop: space[6] }}>
        {sign.isPending ? <Text tone="inkMuted" variant="bodySm">{t('trade.signing')}</Text> : null}
        {lock && !sign.isPending && !sign.data ? (
          <>
            <Text tone="inkMuted" variant="bodySm">{t('guard.pending')}</Text>
            <PendingExplorerLink address={wallet} lock={{ ...lock, cluster: lockNet }} />
          </>
        ) : null}
        {sign.isError ? <SignErrorText error={sign.error} /> : null}
        {sign.data ? (
          <>
            <Text variant="bodySm">{t(outcomeKey(sign.data, 'guard'))}</Text>
            <ConfirmRetry prefix="guard" sign={sign} />
            <PendingExplorerLink address={wallet} sign={sign} />
            <Button label={t('exit.open_incident')} onPress={() => router.replace({ pathname: '/incident/[id]', params: { id: parsed.incidentId } })} />
          </>
        ) : (
          <>
            <Button
              disabled={!prep.data || signing}
              label={t('exit.now', { pct: selected })}
              onPress={() => {
                if (prep.data && !lock) {
                  begin()
                  sign.mutate(prep.data.bundle, { onSigned: refresh, onRetried: refresh })
                }
              }}
              testID="exit-confirm"
            />
            <Button disabled={signing} label={t('exit.keep')} onPress={goBack} variant="secondary" />
          </>
        )}
      </View>
    </Screen>
  )
}
