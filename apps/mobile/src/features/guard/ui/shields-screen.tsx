import { useCallback, useState } from 'react'
import { useRouter, type Href } from 'expo-router'
import { ActivityIndicator, View } from 'react-native'

import { useNet } from '@/features/cluster/data-access/use-net'
import { ModeCard } from '@/features/onboarding/ui/mode-card'
import { PermissionBanners } from '@/features/onboarding/ui/permission-banner'
import { NetworkBadge } from '@/features/shell/ui/network-badge'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { ConfirmRetry } from '@/features/wallet/ui/confirm-retry'
import { PrepErrorText } from '@/features/wallet/ui/prep-error-text'
import { SignErrorText } from '@/features/wallet/ui/sign-error-text'
import { PendingExplorerLink } from '@/features/wallet/ui/pending-explorer-link'
import { outcomeKey } from '@/features/wallet/util/sign-bundle'
import { CoinGeckoAttribution } from '@/lib/attribution'
import { formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Bone } from '@/lib/ui/skeleton'
import { EmptyState, ErrorState } from '@/lib/ui/states'
import { Screen } from '@/lib/ui/screen'
import { TabPage } from '@/lib/ui/tab-page'
import { Text } from '@/lib/ui/text'
import { color, font, space } from '@/lib/ui/tokens'
import { useGuardActions, useGuards } from '../data-access/use-guards'
import { usePositions } from '../data-access/use-positions'
import { canCancel, hasProtected } from '../util/guard'
import { armedCount, buildShields, monitoringOn, protectedTotal, savedTotal } from '../util/shield-rows'
import { ArmGuardCard } from './arm-guard-card'
import { BundlePreview } from './bundle-preview'
import { PositionsSection, PositionsSkeleton } from './positions-section'

/** Drill is the safe way to see a guard work without real funds. */
function TryDrill() {
  const router = useRouter()
  return (
    <View style={{ gap: space[2] }} testID="shields-try">
      <Text tone="inkMuted" variant="label">{t('shields.try_label')}</Text>
      <ModeCard n="drill" onPress={() => router.push('/drill' as Href)} testID="shields-drill" />
    </View>
  )
}

function Total({ label, value }: { label: string; value: string | null }) {
  return (
    <View style={{ flex: 1 }}>
      <Text tone="inkFaint" variant="label">{label}</Text>
      {value === null ? (
        <View style={{ height: 32, justifyContent: 'center', marginTop: space[1] }}><Bone h={24} w={96} /></View>
      ) : (
        <Text style={{ fontFamily: font.monoMedium, fontSize: 28, letterSpacing: -0.56, lineHeight: 32, marginTop: space[1] }} variant="data">{value}</Text>
      )}
    </View>
  )
}

/** Shields tab: Guard statuses, cancel and re-sign with one signature, and "Sell N protected". */
export function ShieldsScreen() {
  const { account, busy: connecting, connect } = useWalletSession()
  const net = useNet()
  const guards = useGuards()
  const list = guards.data?.guards ?? []
  const positions = usePositions()
  const heldMints = [...positions.pending, ...positions.rated, ...positions.spam].map((p) => p.mint)
  const { sign, prep, prepared, locked, lockedMints, mintLock, outcomeMints, cancel, resign, exitAll, sell, confirm, dismiss } = useGuardActions(list, heldMints)
  const [arming, setArming] = useState<string | null>(null)
  const closeArm = useCallback(() => setArming(null), [])
  // While prepare or signing is in flight or the preview is open, new actions are disabled.
  const idle = !prep.isPending && !sign.isPending && !prepared
  const protectedNow = hasProtected(list)
  const exitLocked = list.some((g) => locked.has(g.id))
  const { rows, notRated, hidden } = buildShields({ guards: list, pending: positions.pending, rated: positions.rated, spam: positions.spam, tokens: positions.tokens, loaded: !positions.isPending && !positions.isError })
  const symbolOf = (r: { mint: string; guard: { symbol: string | null } | null }) => positions.tokens[r.mint]?.symbol ?? r.guard?.symbol ?? null
  const monitoring = monitoringOn(guards.data?.heartbeatAt, Date.now())
  const saved = savedTotal(list)
  const armed = armedCount(list)
  // With nothing saved, show the monitoring status instead of "Saved $0".
  const monitoringLine = !saved && monitoring && armed > 0
  const nProtected = list.filter(canCancel).length
  const protectedUsd = protectedTotal(rows)
  // If the amount is 0 or unknown, do not show "$0".
  const exitLabel = protectedUsd > 0 ? t('shields.sell_protected', { n: nProtected, usd: formatUsd(protectedUsd, 0) }) : t('shields.sell_protected_n', { n: nProtected })
  // exit/guard prepare answer 501 mainnet_unsupported on mainnet, so the actions are hidden (devnet only).
  const canAct = net !== 'mainnet'
  // The totals and rows are unknown until both the guards and the wallet positions have answered.
  const loading = guards.isPending || positions.isPending

  const body = !account ? (
    <View style={{ gap: space[3], marginTop: space[4] }}>
      <PermissionBanners permission={false} />
      <View>
        <Text accessibilityRole="header" style={{ fontFamily: font.semibold }}>{t('shields.try_title')}</Text>
        <Text style={{ marginTop: space[1] }} tone="inkMuted" variant="bodySm">{t('shields.try_body')}</Text>
      </View>
      <Text tone="inkMuted" variant="bodySm">{t('guard.connect_first')}</Text>
      <WalletConnectButton button={<Button disabled={connecting} label={t('wallet.connect')} onPress={() => void connect()} />} />
      <TryDrill />
    </View>
  ) : (
    <>
      <PermissionBanners permission={protectedNow} style={{ marginTop: space[4] }} />
      {guards.isError ? <View style={{ marginTop: space[6] }}><ErrorState body={t('shields.error_body')} onRetry={() => void guards.refetch()} title={t('guard.error')} /></View> : null}

      <View style={{ flexDirection: 'row', gap: space[2], marginTop: space[6] }}>
        <Total label={t('shields.protected_now')} value={loading ? null : guards.isError || positions.isError ? '—' : formatUsd(protectedTotal(rows), 0)} />
        {saved && !loading ? <Total label={t('shields.saved')} value={formatUsd(saved, 0)} /> : null}
      </View>
      {monitoringLine ? <Text accessibilityLiveRegion="polite" style={{ marginTop: space[3] }} tone="clean" variant="bodySm">{t('shields.monitoring_armed', { n: armed })}</Text> : null}

      {prepared ? <View style={{ marginTop: space[4] }}><BundlePreview busy={sign.isPending} onBack={dismiss} onConfirm={confirm} p={prepared} /></View> : null}
      <View style={{ gap: space[2], marginTop: prep.isPending || sign.isPending || prep.isError || sign.isError || sign.data ? space[4] : 0 }}>
        {prep.isPending ? <ActivityIndicator accessibilityLabel={t('overlay.loading')} color={color.inkFaint} /> : null}
        {sign.isPending ? <Text tone="inkMuted" variant="bodySm">{t('trade.signing')}</Text> : null}
        {prep.isError ? <PrepErrorText error={prep.error} /> : null}
        {sign.isError ? <SignErrorText error={sign.error} /> : null}
        {sign.data ? <Text variant="bodySm">{t(outcomeKey(sign.data, 'guard'))}</Text> : null}
        <ConfirmRetry prefix="guard" sign={sign} />
        <PendingExplorerLink address={account.address} sign={sign} />
      </View>

      {loading && !positions.isError && !rows.length && !notRated.length ? <PositionsSkeleton /> : null}
      {positions.isError ? <View style={{ marginTop: space[6] }}><ErrorState body={t('shields.error_body')} title={t('shields.positions_error')} /></View> : null}
      {guards.isSuccess && !positions.isPending && !positions.isError && !rows.length && !notRated.length && !hidden.length ? (
        <View style={{ gap: space[4], marginTop: space[6] }}>
          <EmptyState body={t('guard.empty')} title={t('shields.positions_empty')} />
          <TryDrill />
        </View>
      ) : null}
      <PositionsSection
        actions={{ armable: (m) => positions.tokens[m]?.guardSupported, canAct, lockOf: (m) => (sign.isPending || (sign.data && outcomeMints.includes(m)) ? undefined : mintLock(m)), dead: (g) => !idle || locked.has(g.id), deadMint: (m) => !idle || lockedMints.has(m), onArm: setArming, onCancel: cancel, onResign: resign, onSell: sell }}
        footer={protectedNow && canAct ? <View style={{ marginTop: space[4] }}><Button accessibilityLabel={exitLabel} danger disabled={!idle || exitLocked} label={exitLabel} onPress={exitAll} testID="shields-exit-all" variant="secondary" /></View> : null}
        hidden={hidden}
        key={net}
        notRated={notRated}
        rows={rows}
        symbolOf={symbolOf}
      />
    </>
  )

  if (arming && account) {
    return (
      <Screen back={t('screen.shields.title')} bottomInset={false} onBack={closeArm} scrollKey={`arm:${arming}`} topGap={space[4]}>
        <View style={{ marginTop: space[4] }}>
          <ArmGuardCard mint={arming} />
        </View>
      </Screen>
    )
  }

  return (
    <TabPage scrollKey={[!!prepared, prep.isError, sign.isPending, !!sign.data, sign.isError].join()} status={account && monitoring && !monitoringLine ? t('ui.monitoring_on') : null} title={t('screen.shields.title')}>
      <NetworkBadge style={{ marginTop: space[2] }} />
      {body}
      <View style={{ marginTop: space[4] }}>
        <CoinGeckoAttribution variant="footer" />
      </View>
    </TabPage>
  )
}
