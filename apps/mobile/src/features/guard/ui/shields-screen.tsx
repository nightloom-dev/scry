import Ionicons from '@expo/vector-icons/Ionicons'
import type { Guard } from '@scry/shared'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'

import { useNet } from '@/features/cluster/data-access/use-net'
import { AssistantLostBanner, PermissionBanner } from '@/features/onboarding/ui/permission-banner'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { ellipsify } from '@/features/wallet/util/ellipsify'
import { formatError } from '@/features/wallet/util/format-error'
import { isWalletCanceled } from '@/features/wallet/util/is-wallet-canceled'
import { isSignDeclined, outcomeKey } from '@/features/wallet/util/sign-bundle'
import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useGuardActions, useGuards } from '../data-access/use-guards'
import { canCancel, hasProtected, STATUS_VIEW } from '../util/guard'
import { BundlePreview } from './bundle-preview'
import { PositionsSection } from './positions-section'

const btn = (dead: boolean) => `items-center rounded-xl p-3 ${dead ? 'bg-neutral-300 dark:bg-neutral-700' : 'bg-neutral-200 dark:bg-neutral-800'}`

function GuardRow({ g, dead, onCancel, onResign }: { g: Guard; dead: boolean; onCancel: () => void; onResign: () => void }) {
  const v = STATUS_VIEW[g.status]
  const { isDark } = useTheme()
  const name = g.symbol ?? ellipsify(g.mint, 4)
  const params = t('guard.params', { pct: g.params.floorPct, b: t(g.params.stageB ? 'guard.on' : 'guard.off'), sens: t(`guard.sensitivity.${g.params.sensitivity}`) })
  return (
    <View className="gap-2 rounded-2xl bg-neutral-100 p-4 dark:bg-neutral-900">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-lg font-bold text-foreground">{name}</Text>
        <View accessible accessibilityLabel={t(v.labelKey)} className={`flex-row items-center gap-1 rounded-full px-3 py-1 ${v.bgClass}`}>
          <Ionicons color={isDark ? v.color.dark : v.color.light} name={v.icon} size={18} />
          <Text className={`font-semibold ${v.textClass}`}>{t(v.labelKey)}</Text>
        </View>
      </View>
      <Text className="text-muted">{params}</Text>
      {g.savedUsd !== null ? <Text className="text-foreground">{t('guard.saved', { usd: formatUsd(g.savedUsd) })}</Text> : null}
      {g.status === 'NEEDS_RESIGN' ? (
        <Pressable accessibilityLabel={`${t('guard.resign')}: ${name}`} accessibilityRole="button" accessibilityState={{ disabled: dead }} className={btn(dead)} disabled={dead} onPress={onResign}>
          <Text className="font-semibold text-foreground">{t('guard.resign')}</Text>
        </Pressable>
      ) : null}
      {canCancel(g) ? (
        <>
          <Text className="text-muted">{t('guard.cancel_hint')}</Text>
          <Pressable accessibilityLabel={`${t('guard.cancel')}: ${name}`} accessibilityRole="button" accessibilityState={{ disabled: dead }} className={btn(dead)} disabled={dead} onPress={onCancel}>
            <Text className="font-semibold text-foreground">{t('guard.cancel')}</Text>
          </Pressable>
        </>
      ) : null}
    </View>
  )
}

/** Вкладка «Щиты» §4.9: статусы Guard, отмена и re-sign одной подписью, «Выйти из всех защищённых». */
export function ShieldsScreen() {
  const { account, busy: connecting, connect } = useWalletSession()
  const net = useNet()
  const guards = useGuards()
  const list = guards.data?.guards ?? []
  const { sign, prep, prepared, locked, cancel, resign, exitAll, confirm, dismiss } = useGuardActions(list)
  const declined = sign.isError && isSignDeclined(sign.error)
  const failed = sign.isError && !isWalletCanceled(sign.error) && !declined
  // Пока идёт prepare/подпись или открыт предпросмотр, новые действия закрыты.
  const idle = !prep.isPending && !sign.isPending && !prepared
  const protectedNow = hasProtected(list)
  const exitLocked = list.some((g) => locked.has(g.id))

  if (!account) {
    return (
      <View className="gap-3">
        <AssistantLostBanner />
        <Text className="text-foreground">{t('guard.connect_first')}</Text>
        <WalletConnectButton
          button={
            <Pressable accessibilityRole="button" className="items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white" disabled={connecting} onPress={() => void connect()}>
              <Text className="font-bold text-white dark:text-black">{t('wallet.connect')}</Text>
            </Pressable>
          }
        />
      </View>
    )
  }

  return (
    <View className="gap-4">
      <AssistantLostBanner />
      {protectedNow ? <PermissionBanner /> : null}
      {guards.isPending ? <ActivityIndicator accessibilityLabel={t('overlay.loading')} /> : null}
      {guards.isError ? <Text className="text-foreground">{t('guard.error')}</Text> : null}
      {guards.isSuccess && !list.length ? <Text className="text-muted">{t('guard.empty')}</Text> : null}
      {list.map((g) => <GuardRow dead={!idle || locked.has(g.id)} g={g} key={`${net}${g.id}`} onCancel={() => cancel(g)} onResign={() => resign(g)} />)}

      {protectedNow ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !idle || exitLocked }}
          className={`items-center rounded-2xl p-4 ${!idle || exitLocked ? 'bg-neutral-300 dark:bg-neutral-700' : 'bg-red-700'}`}
          disabled={!idle || exitLocked}
          onPress={exitAll}
        >
          {prep.isPending ? <ActivityIndicator color="#fff" /> : <Text className="text-base font-bold text-white">{t('guard.exit_all')}</Text>}
        </Pressable>
      ) : null}

      {prepared ? <BundlePreview busy={sign.isPending} onBack={dismiss} onConfirm={confirm} p={prepared} /> : null}
      {sign.isPending ? <Text className="text-muted">{t('trade.signing')}</Text> : null}
      {prep.isError ? <Text className="text-red-700 dark:text-red-400">{t('trade.failed_msg', { msg: formatError(prep.error) })}</Text> : null}
      {declined ? <Text className="text-muted">{t('trade.declined')}</Text> : null}
      {failed ? <Text className="text-red-700 dark:text-red-400">{t('trade.failed_msg', { msg: formatError(sign.error) })}</Text> : null}
      {sign.data ? <Text className="text-foreground">{t(outcomeKey(sign.data, 'guard'))}</Text> : null}

      <PositionsSection />

      <View className="flex-row flex-wrap gap-2">
        <ComputedBySCRY />
        <CoinGeckoAttribution variant="badge" />
      </View>
      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
