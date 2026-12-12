import type { ArmRequest } from '@scry/shared'
import { type ReactNode, useState } from 'react'
import { View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { ellipsify, formatError } from '@/lib/format'
import { ConfirmRetry } from '@/features/wallet/ui/confirm-retry'
import { SignErrorText } from '@/features/wallet/ui/sign-error-text'
import { SignStatus } from '@/features/wallet/ui/sign-status'
import { useSignLock } from '@/features/wallet/data-access/use-sign-lock'
import { PendingExplorerLink } from '@/features/wallet/ui/pending-explorer-link'
import { isPendingOutcome, outcomeKey } from '@/features/wallet/util/sign-bundle'
import { t } from '@/lib/i18n'
import { getSensitivity } from '@/lib/sensitivity'
import { Button } from '@/lib/ui/button'
import { Chip, Segmented, Slider, Switch } from '@/lib/ui/controls'
import { Text } from '@/lib/ui/text'
import { color, radius, space } from '@/lib/ui/tokens'
import { floorView } from '../../trade/util/trade'
import { useGuardActions } from '../data-access/use-guards'
import { BundlePreview } from './bundle-preview'
import { armDefaults, clampFloor, DEFAULT_FLOOR, FLOOR_MAX, FLOOR_MIN, SENSITIVITIES } from '../util/guard'

/** Строка 44 dp: подпись label слева, значение справа; строки склеены линиями 1 px. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[4], justifyContent: 'space-between', minHeight: 44 }}>
      <Text style={{ flexShrink: 1 }} tone="inkFaint" variant="label">{label}</Text>
      {children}
    </View>
  )
}

/** Блок «Модель доверия» (§4.9): что SCRY может, чего не может, что вы можете. */
export function GuardPermits({ address }: { address?: string }) {
  const rows = [
    ['can', 'ink', t('guard.trust_can', { addr: address ? ellipsify(address, 4) : t('guard.trust_wallet') })],
    ['cannot', 'inkMuted', t('guard.trust_cannot')],
    ['you', 'ink', t('guard.trust_you')],
  ] as const
  return (
    <View accessible style={{ backgroundColor: color.bg000, borderColor: color.line, borderRadius: radius.sm, borderWidth: 1, gap: space[1], padding: space[3] }}>
      <Text style={{ marginBottom: space[1] }} variant="label">{t('guard.trust')}</Text>
      {rows.map(([k, tone, text]) => (
        <View key={k} style={{ flexDirection: 'row', gap: space[3] }}>
          <Text style={{ lineHeight: 20, width: 52 }} tone="inkFaint" variant="label">{t(`guard.${k}`)}</Text>
          <Text style={{ flex: 1 }} tone={tone} variant="bodySm">{text}</Text>
        </View>
      ))}
    </View>
  )
}

/** Кадр ArmGuard §4.9: порог 15–60%, Ступень B, чувствительность, модель доверия -> одна подпись. */
export function ArmGuardCard({ mint, onDone }: { mint: string; onDone?: () => void }) {
  const { account, busy: connecting, connect } = useWalletSession()
  const [params, setParams] = useState<ArmRequest>(() => armDefaults(getSensitivity()))
  const { sign, prep, prepared, arm, confirm, dismiss } = useGuardActions()
  const { lock, begin } = useSignLock(mint, sign) // после «закрыть → открыть» итога нет, а подпись прошлого Arm ещё может пройти (A-60)
  const off = prep.isPending || !!sign.data || !!lock
  const frozen = prep.isPending || sign.isPending // параметры не меняем, пока prepare/подпись в пути: подписывается ровно то, что на экране
  const shown = floorView(params.floorPct, prepared?.floorPct)
  const set = (p: Partial<ArmRequest>) => {
    if (frozen) return
    setParams((v) => ({ ...v, ...p })); if (prepared) dismiss() }

  return (
    <View style={{ gap: space[4] }}>
      <Text variant="heading">{t('guard.title')}</Text>

      <View>
        <Row label={t('guard.stage_a')}><Text variant="data">{t('guard.always_on')}</Text></Row>
        <Row label={t('guard.stage_b_label')}><Switch label={t('guard.stage_b')} onChange={(v) => set({ stageB: v })} value={params.stageB} /></Row>
        <Row label={t('guard.floor_title')}>
          <Text accessibilityLiveRegion="polite" variant="data">{shown.pct === null ? t('guard.floor_auto') : t(shown.auto ? 'guard.floor_value_auto' : 'guard.floor_value', { pct: shown.pct })}</Text>
        </Row>
      </View>
      <Text tone="inkMuted" variant="bodySm">{t('guard.stage_b')}</Text>

      <View>
        <Slider label={t('guard.floor_title')} max={FLOOR_MAX} min={FLOOR_MIN} onChange={(v) => set({ floorPct: clampFloor(v) })} value={shown.pct ?? DEFAULT_FLOOR} />
        <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3] }}>
          <Chip label={t('guard.floor_auto')} on={shown.auto} onPress={() => set({ floorPct: null })} />
          <Text style={{ flex: 1 }} tone="inkFaint" variant="bodySm">{t('guard.default_floor')}</Text>
        </View>
      </View>

      <View style={{ gap: space[2] }}>
        <Text tone="inkFaint" variant="label">{t('guard.sensitivity')}</Text>
        <Segmented label={t('guard.sensitivity')} onChange={(s) => set({ sensitivity: s })} options={SENSITIVITIES.map((s) => ({ value: s, label: t(`guard.sensitivity.${s}`) }))} value={params.sensitivity} />
      </View>

      <GuardPermits address={account?.address} />

      {!account ? (
        <WalletConnectButton button={<Button disabled={connecting} label={t('wallet.connect')} onPress={() => void connect()} />} />
      ) : prepared ? (
        <BundlePreview armParams={params} busy={sign.isPending} onBack={dismiss} onConfirm={() => { if (!lock) { begin(); confirm() } }} p={prepared} />
      ) : (
        <Button accessibilityLabel={t('guard.arm')} disabled={off} label={prep.isPending ? t('guard.preparing') : t('guard.sign_delegate')} onPress={() => arm(mint, params)} />
      )}
      {lock && !sign.isPending && !sign.data ? (
        <SignStatus body={t('sign.sent_body')} kind="sent" title={t('sign.sent_title')}>
          <PendingExplorerLink address={account?.address} lock={lock} />
        </SignStatus>
      ) : null}
      {sign.isPending ? <SignStatus body={t('sign.waiting_body')} kind="waiting" title={t('sign.waiting_title')} /> : null}
      {prep.isError ? <Text tone="danger" variant="bodySm">{t('trade.failed_msg', { msg: formatError(prep.error) })}</Text> : null}
      {sign.isError ? <SignErrorText error={sign.error} /> : null}
      {sign.data ? (
        <View style={{ gap: space[2] }}>
          {isPendingOutcome(sign.data) ? (
            <SignStatus body={t(outcomeKey(sign.data, 'guard'))} kind="unknown" title={t('sign.unknown_title')}>
              <ConfirmRetry prefix="guard" sign={sign} />
              <PendingExplorerLink address={account?.address} sign={sign} />
            </SignStatus>
          ) : (
            <Text variant="body">{t(outcomeKey(sign.data, 'guard'))}</Text>
          )}
          <Button label={t('overlay.back')} onPress={onDone} variant="secondary" />
        </View>
      ) : null}
    </View>
  )
}
