import { useState } from 'react'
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
import { EmptyState, ErrorState } from '@/lib/ui/states'
import { TabPage } from '@/lib/ui/tab-page'
import { Text } from '@/lib/ui/text'
import { color, font, space } from '@/lib/ui/tokens'
import { useGuardActions, useGuards } from '../data-access/use-guards'
import { usePositions } from '../data-access/use-positions'
import { canCancel, hasProtected } from '../util/guard'
import { armedCount, buildShields, monitoringOn, protectedTotal, savedTotal } from '../util/shield-rows'
import { ArmGuardCard } from './arm-guard-card'
import { BundlePreview } from './bundle-preview'
import { PositionsSection } from './positions-section'

/** What Shields would show, and a way to see it work without real funds. */
function TryIt({ body, title }: { body: string; title: string }) {
  const router = useRouter()
  return (
    <View style={{ gap: space[3] }} testID="shields-try">
      <View>
        <Text accessibilityRole="header" style={{ fontFamily: font.semibold }}>{title}</Text>
        <Text style={{ marginTop: space[1] }} tone="inkMuted" variant="bodySm">{body}</Text>
      </View>
      <ModeCard compact n="sandbox" onPress={() => router.push('/sandbox' as Href)} testID="shields-sandbox" />
      <ModeCard compact n="drill" onPress={() => router.push('/drill' as Href)} testID="shields-drill" />
    </View>
  )
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text tone="inkFaint" variant="label">{label}</Text>
      <Text style={{ fontFamily: font.monoMedium, fontSize: 28, letterSpacing: -0.56, lineHeight: 32, marginTop: space[1] }} variant="data">{value}</Text>
    </View>
  )
}

/** Вкладка «Щиты» §4.9 (макет Shields): статусы Guard, отмена и re-sign одной подписью, «Выйти из всех защищённых». */
export function ShieldsScreen() {
  const { account, busy: connecting, connect } = useWalletSession()
  const net = useNet()
  const guards = useGuards()
  const list = guards.data?.guards ?? []
  const positions = usePositions()
  const heldMints = [...positions.pending, ...positions.rated, ...positions.spam].map((p) => p.mint)
  const { sign, prep, prepared, locked, lockedMints, mintLock, cancel, resign, exitAll, sell, confirm, dismiss } = useGuardActions(list, heldMints)
  const [arming, setArming] = useState<string | null>(null)
  // Пока идёт prepare/подпись или открыт предпросмотр, новые действия закрыты.
  const idle = !prep.isPending && !sign.isPending && !prepared
  const protectedNow = hasProtected(list)
  const exitLocked = list.some((g) => locked.has(g.id))
  const { rows, notRated, hidden } = buildShields({ guards: list, pending: positions.pending, rated: positions.rated, spam: positions.spam, tokens: positions.tokens, loaded: !positions.isPending && !positions.isError })
  const symbolOf = (r: { mint: string; guard: { symbol: string | null } | null }) => positions.tokens[r.mint]?.symbol ?? r.guard?.symbol ?? null
  const monitoring = monitoringOn(guards.data?.heartbeatAt, Date.now())
  const saved = savedTotal(list)
  const armed = armedCount(list)
  // Нет спасённого — «Saved $0» не показываем, вместо него статус мониторинга.
  const monitoringLine = !saved && monitoring && armed > 0
  const nProtected = list.filter(canCancel).length
  const protectedUsd = protectedTotal(rows)
  // Сумма 0 или неизвестна — не показываем «$0».
  const exitLabel = protectedUsd > 0 ? t('shields.sell_protected', { n: nProtected, usd: formatUsd(protectedUsd, 0) }) : t('shields.sell_protected_n', { n: nProtected })
  // exit/guard prepare на mainnet отвечают 501 mainnet_unsupported: действия скрываем.
  const canAct = net !== 'mainnet'

  const body = !account ? (
    <View style={{ gap: space[3], marginTop: space[4] }}>
      <PermissionBanners permission={false} />
      <TryIt body={t('shields.try_body')} title={t('shields.try_title')} />
      <Text tone="inkMuted" variant="bodySm">{t('guard.connect_first')}</Text>
      <WalletConnectButton button={<Button disabled={connecting} label={t('wallet.connect')} onPress={() => void connect()} />} />
    </View>
  ) : (
    <>
      <PermissionBanners permission={protectedNow} style={{ marginTop: space[4] }} />
      {guards.isPending ? <ActivityIndicator accessibilityLabel={t('overlay.loading')} color={color.inkFaint} style={{ marginTop: space[6] }} /> : null}
      {guards.isError ? <View style={{ marginTop: space[6] }}><ErrorState body={t('shields.error_body')} onRetry={() => void guards.refetch()} title={t('guard.error')} /></View> : null}

      <View style={{ flexDirection: 'row', gap: space[2], marginTop: space[6] }}>
        <Total label={t('shields.protected_now')} value={formatUsd(protectedTotal(rows), 0)} />
        {saved ? <Total label={t('shields.saved')} value={formatUsd(saved, 0)} /> : null}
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

      {positions.isPending ? <ActivityIndicator accessibilityLabel={t('overlay.loading')} color={color.inkFaint} style={{ marginTop: space[6] }} /> : null}
      {positions.isError ? <View style={{ marginTop: space[6] }}><ErrorState body={t('shields.error_body')} title={t('shields.positions_error')} /></View> : null}
      {guards.isSuccess && !positions.isPending && !positions.isError && !rows.length && !notRated.length && !hidden.length ? (
        <View style={{ gap: space[4], marginTop: space[6] }}>
          <EmptyState body={t('guard.empty')} title={t('shields.positions_empty')} />
          <TryIt body={t('shields.try_body')} title={t('shields.try_title')} />
        </View>
      ) : null}
      <PositionsSection
        actions={{ armable: (m) => positions.tokens[m]?.guardSupported, canAct, lockOf: (m) => (sign.data ? undefined : mintLock(m)), dead: (g) => !idle || locked.has(g.id), deadMint: (m) => !idle || lockedMints.has(m), onArm: setArming, onCancel: cancel, onResign: resign, onSell: sell }}
        signed={!!sign.data}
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
      <TabPage scrollKey={`arm:${arming}`} status={null} title={t('screen.shields.title')}>
        <View style={{ gap: space[4], marginTop: space[4] }}>
          <Button label={t('overlay.back')} onPress={() => setArming(null)} variant="secondary" />
          <ArmGuardCard mint={arming} onDone={() => setArming(null)} />
        </View>
      </TabPage>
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
