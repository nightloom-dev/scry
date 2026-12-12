import type { ArmRequest } from '@scry/shared'
import { useState } from 'react'
import { ActivityIndicator, Pressable, Switch, Text, View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { formatError } from '@/lib/format'
import { ConfirmRetry } from '@/features/wallet/ui/confirm-retry'
import { SignErrorText } from '@/features/wallet/ui/sign-error-text'
import { useSignLock } from '@/features/wallet/data-access/use-sign-lock'
import { PendingExplorerLink } from '@/features/wallet/ui/pending-explorer-link'
import { outcomeKey } from '@/features/wallet/util/sign-bundle'
import { t } from '@/lib/i18n'
import { chip, chipText } from '@/lib/ui/chip'
import { DEFAULT_ARM, floorView } from '../../trade/util/trade'
import { useGuardActions } from '../data-access/use-guards'
import { BundlePreview } from './bundle-preview'
import { FLOOR_MAX, FLOOR_MIN, nextFloor, SENSITIVITIES } from '../util/guard'

/** Блок «Что вы разрешаете» (§4.9, модель доверия). */
export function GuardPermits() {
  return (
    <View accessible className="gap-1 rounded-2xl bg-neutral-100 p-4 dark:bg-neutral-900">
      <Text className="font-semibold text-foreground">{t('guard.permits')}</Text>
      <Text className="text-foreground">{t('guard.permits_body')}</Text>
    </View>
  )
}

/** Кадр ArmGuard §4.9: порог 15–60%, Ступень B, чувствительность, «Что вы разрешаете» -> одна подпись. */
export function ArmGuardCard({ mint, onDone }: { mint: string; onDone?: () => void }) {
  const { account, busy: connecting, connect } = useWalletSession()
  const [params, setParams] = useState<ArmRequest>(DEFAULT_ARM)
  const { sign, prep, prepared, arm, confirm, dismiss } = useGuardActions()
  const { lock, begin } = useSignLock(mint, sign) // после «закрыть → открыть» итога нет, а подпись прошлого Arm ещё может пройти (A-60)
  const off = prep.isPending || !!sign.data || !!lock
  const frozen = prep.isPending || sign.isPending // параметры не меняем, пока prepare/подпись в пути: подписывается ровно то, что на экране
  const shown = floorView(params.floorPct, prepared?.floorPct)
  const step = (dir: 1 | -1) => set({ floorPct: nextFloor(params.floorPct, prepared?.floorPct, dir) })
  const set = (p: Partial<ArmRequest>) => {
    if (frozen) return
    setParams((v) => ({ ...v, ...p })); if (prepared) dismiss() }

  return (
    <View className="gap-4">
      <Text className="text-lg font-semibold text-foreground">{t('guard.title')}</Text>

      <View className="gap-2">
        <Text className="font-semibold text-foreground">{t('guard.floor_title')}</Text>
        <View className="flex-row items-center gap-3">
          <Pressable accessibilityLabel={t('guard.floor_less')} accessibilityRole="button" accessibilityState={{ disabled: frozen || (shown.pct ?? 0) <= FLOOR_MIN && !shown.auto }} className={chip(false)} disabled={frozen || (shown.pct ?? 0) <= FLOOR_MIN && !shown.auto} onPress={() => step(-1)}>
            <Text className={chipText(false)}>-</Text>
          </Pressable>
          <Text accessibilityLiveRegion="polite" className="min-w-24 text-center text-xl font-extrabold text-foreground">{shown.pct === null ? t('guard.floor_auto') : t(shown.auto ? 'guard.floor_value_auto' : 'guard.floor_value', { pct: shown.pct })}</Text>
          <Pressable accessibilityLabel={t('guard.floor_more')} accessibilityRole="button" accessibilityState={{ disabled: frozen || (shown.pct ?? 0) >= FLOOR_MAX && !shown.auto }} className={chip(false)} disabled={frozen || (shown.pct ?? 0) >= FLOOR_MAX && !shown.auto} onPress={() => step(1)}>
            <Text className={chipText(false)}>+</Text>
          </Pressable>
        </View>
        <Pressable accessibilityLabel={t('guard.floor_auto_btn')} accessibilityRole="button" accessibilityState={{ selected: shown.auto, disabled: frozen }} className={chip(shown.auto)} disabled={frozen} onPress={() => set({ floorPct: null })}>
          <Text className={chipText(shown.auto)}>{t('guard.floor_auto')}</Text>
        </Pressable>
        {shown.pct !== null ? <Text className="text-muted">{t('guard.floor', { pct: shown.pct })}</Text> : null}
        <Text className="text-muted">{t('guard.floor_range')} {t('guard.default_floor')}</Text>
      </View>

      <View className="flex-row items-center justify-between gap-3">
        <Text className="flex-1 text-foreground">{t('guard.stage_b')}</Text>
        <Switch disabled={frozen} accessibilityLabel={t('guard.stage_b')} onValueChange={(v) => set({ stageB: v })} value={params.stageB} />
      </View>

      <View className="gap-2">
        <Text className="font-semibold text-foreground">{t('guard.sensitivity')}</Text>
        <View className="flex-row gap-2">
          {SENSITIVITIES.map((s) => (
            <Pressable accessibilityRole="button" accessibilityState={{ selected: params.sensitivity === s, disabled: frozen }} className={chip(params.sensitivity === s)} disabled={frozen} key={s} onPress={() => set({ sensitivity: s })}>
              <Text className={chipText(params.sensitivity === s)}>{t(`guard.sensitivity.${s}`)}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <GuardPermits />

      {!account ? (
        <WalletConnectButton
          button={
            <Pressable accessibilityRole="button" className="items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white" disabled={connecting} onPress={() => void connect()}>
              <Text className="font-bold text-white dark:text-black">{t('wallet.connect')}</Text>
            </Pressable>
          }
        />
      ) : prepared ? (
        <BundlePreview armParams={params} busy={sign.isPending} onBack={dismiss} onConfirm={() => { if (!lock) { begin(); confirm() } }} p={prepared} />
      ) : (
        <Pressable
          accessibilityLabel={t('guard.arm')}
          accessibilityRole="button"
          accessibilityState={{ disabled: off }}
          className={`items-center rounded-2xl p-4 ${off ? 'bg-neutral-300 dark:bg-neutral-700' : 'bg-green-700'}`}
          disabled={off}
          onPress={() => arm(mint, params)}
        >
          {prep.isPending ? <ActivityIndicator color="#fff" /> : <Text className="text-base font-bold text-white">{t('guard.arm')}</Text>}
        </Pressable>
      )}
      {lock && !sign.isPending && !sign.data ? (
        <View className="gap-2">
          <Text className="text-foreground">{t('guard.pending')}</Text>
          <PendingExplorerLink address={account?.address} lock={lock} />
        </View>
      ) : null}
      {sign.isPending ? <Text className="text-muted">{t('trade.signing')}</Text> : null}
      {prep.isError ? <Text className="text-red-700 dark:text-red-400">{t('trade.failed_msg', { msg: formatError(prep.error) })}</Text> : null}
      {sign.isError ? <SignErrorText error={sign.error} /> : null}
      {sign.data ? (
        <View className="gap-2">
          <Text className="text-foreground">{t(outcomeKey(sign.data, 'guard'))}</Text>
          <ConfirmRetry prefix="guard" sign={sign} />
          <PendingExplorerLink address={account?.address} sign={sign} />
          <Pressable accessibilityRole="button" onPress={onDone}>
            <Text className="font-semibold text-foreground">{t('overlay.back')}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  )
}
