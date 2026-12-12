import { ActivityIndicator, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { useNet } from '@/features/cluster/data-access/use-net'
import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { wasAssistantAssigned } from '@/features/onboarding/data-access/onboarding-flag'
import { AssistantLostBanner, PermissionBanner } from '@/features/onboarding/ui/permission-banner'
import { assistantLost, bannerKind } from '@/features/onboarding/util/onboarding'
import { NetworkBadge } from '@/features/shell/ui/network-badge'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { ConfirmRetry } from '@/features/wallet/ui/confirm-retry'
import { SignErrorText } from '@/features/wallet/ui/sign-error-text'
import { PendingExplorerLink } from '@/features/wallet/ui/pending-explorer-link'
import { outcomeKey } from '@/features/wallet/util/sign-bundle'
import { CoinGeckoAttribution } from '@/lib/attribution'
import { formatError, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { PageHeader } from '@/lib/ui/page-header'
import { EmptyState, ErrorState } from '@/lib/ui/states'
import { Text } from '@/lib/ui/text'
import { color, font, space } from '@/lib/ui/tokens'
import { useGuardActions, useGuards } from '../data-access/use-guards'
import { usePositions } from '../data-access/use-positions'
import { hasProtected } from '../util/guard'
import { buildShields, monitoringOn, protectedTotal, savedTotal } from '../util/shield-rows'
import { BundlePreview } from './bundle-preview'
import { PositionsSection } from './positions-section'

/** Баннеры прав; обёртка без отступа, если баннеров нет. */
function Banners({ protectedNow }: { protectedNow: boolean }) {
  const { status } = usePermissions()
  const lost = assistantLost(wasAssistantAssigned(), status)
  const permission = protectedNow && !!bannerKind(status)
  if (!lost && !permission) return null
  return (
    <View style={{ gap: space[2], marginTop: space[4] }}>
      <AssistantLostBanner />
      {protectedNow ? <PermissionBanner /> : null}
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
  const insets = useSafeAreaInsets()
  const { account, busy: connecting, connect } = useWalletSession()
  const net = useNet()
  const { cluster } = useAppCluster()
  const guards = useGuards()
  const list = guards.data?.guards ?? []
  const positions = usePositions()
  const { sign, prep, prepared, locked, cancel, resign, exitAll, confirm, dismiss } = useGuardActions(list)
  // Пока идёт prepare/подпись или открыт предпросмотр, новые действия закрыты.
  const idle = !prep.isPending && !sign.isPending && !prepared
  const protectedNow = hasProtected(list)
  const exitLocked = list.some((g) => locked.has(g.id))
  const { rows, notRated, hidden } = buildShields({ guards: list, pending: positions.pending, rated: positions.rated, spam: positions.spam, tokens: positions.tokens, loaded: !positions.isPending && !positions.isError })
  const symbolOf = (r: { mint: string; guard: { symbol: string | null } | null }) => positions.tokens[r.mint]?.symbol ?? r.guard?.symbol ?? null
  const monitoring = monitoringOn(guards.data?.heartbeatAt, Date.now())

  const body = !account ? (
    <View style={{ gap: space[3], marginTop: space[4] }}>
      <AssistantLostBanner />
      <Text>{t('guard.connect_first')}</Text>
      <WalletConnectButton button={<Button disabled={connecting} label={t('wallet.connect')} onPress={() => void connect()} />} />
    </View>
  ) : (
    <>
      <Banners protectedNow={protectedNow} />
      {guards.isPending ? <ActivityIndicator accessibilityLabel={t('overlay.loading')} color={color.inkFaint} style={{ marginTop: space[6] }} /> : null}
      {guards.isError ? <View style={{ marginTop: space[6] }}><ErrorState body={t('shields.error_body')} onRetry={() => void guards.refetch()} title={t('guard.error')} /></View> : null}

      <View style={{ flexDirection: 'row', gap: space[2], marginTop: space[6] }}>
        <Total label={t('shields.saved')} value={formatUsd(savedTotal(list), 0)} />
        <Total label={t('shields.protected_now')} value={formatUsd(protectedTotal(rows), 0)} />
      </View>

      {protectedNow ? (
        <View style={{ marginTop: space[4] }}>
          <Button disabled={!idle || exitLocked} label={t('guard.exit_all')} onPress={exitAll} testID="shields-exit-all" variant="secondary" />
        </View>
      ) : null}

      {prepared ? <BundlePreview busy={sign.isPending} onBack={dismiss} onConfirm={confirm} p={prepared} /> : null}
      <View style={{ gap: space[2], marginTop: prep.isPending || sign.isPending || prep.isError || sign.isError || sign.data ? space[4] : 0 }}>
        {prep.isPending ? <ActivityIndicator accessibilityLabel={t('overlay.loading')} color={color.inkFaint} /> : null}
        {sign.isPending ? <Text tone="inkMuted" variant="bodySm">{t('trade.signing')}</Text> : null}
        {prep.isError ? <Text tone="danger" variant="bodySm">{t('trade.failed_msg', { msg: formatError(prep.error) })}</Text> : null}
        {sign.isError ? <SignErrorText error={sign.error} /> : null}
        {sign.data ? <Text variant="bodySm">{t(outcomeKey(sign.data, 'guard'))}</Text> : null}
        <ConfirmRetry prefix="guard" sign={sign} />
        <PendingExplorerLink address={account.address} sign={sign} />
      </View>

      {positions.isPending ? <ActivityIndicator accessibilityLabel={t('overlay.loading')} color={color.inkFaint} style={{ marginTop: space[6] }} /> : null}
      {positions.isError ? <View style={{ marginTop: space[6] }}><ErrorState body={t('shields.error_body')} title={t('shields.positions_error')} /></View> : null}
      {guards.isSuccess && !positions.isPending && !positions.isError && !rows.length && !notRated.length && !hidden.length ? (
        <EmptyState body={t('guard.empty')} title={t('shields.positions_empty')} />
      ) : null}
      <PositionsSection
        actions={{ dead: (g) => !idle || locked.has(g.id), onCancel: cancel, onResign: resign }}
        hidden={hidden}
        key={net}
        notRated={notRated}
        rows={rows}
        symbolOf={symbolOf}
      />
    </>
  )

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: space[8], paddingHorizontal: space[6], paddingTop: insets.top + space[8] }} contentInsetAdjustmentBehavior="never" keyboardShouldPersistTaps="handled" style={{ backgroundColor: color.bg000, flex: 1 }}>
      <PageHeader status={account && monitoring ? t('ui.monitoring_on') : null} title={t('screen.shields.title')} />
      {cluster.id === 'solana:devnet' ? <View style={{ marginTop: space[2] }}><NetworkBadge /></View> : null}
      {body}
      <View style={{ marginTop: space[4] }}>
        <CoinGeckoAttribution variant="footer" />
      </View>
    </ScrollView>
  )
}
