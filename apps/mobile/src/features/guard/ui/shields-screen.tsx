import Ionicons from '@expo/vector-icons/Ionicons'
import type { Guard } from '@scry/shared'
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native'

import { useNet } from '@/features/cluster/data-access/use-net'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { ellipsify } from '@/features/wallet/util/ellipsify'
import { formatError } from '@/features/wallet/util/format-error'
import { isWalletCanceled } from '@/features/wallet/util/is-wallet-canceled'
import { isSignDeclined } from '@/features/wallet/util/sign-bundle'
import { formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useGuardActions, useGuards } from '../data-access/use-guards'
import { canCancel, hasProtected, outcomeKey, STATUS_VIEW } from '../util/guard'

function GuardRow({ g, busy, onCancel }: { g: Guard; busy: boolean; onCancel: () => void }) {
  const v = STATUS_VIEW[g.status]
  const name = g.symbol ?? ellipsify(g.mint, 4)
  const params = t('guard.params', { pct: g.params.floorPct, b: t(g.params.stageB ? 'guard.on' : 'guard.off'), sens: t(`guard.sensitivity.${g.params.sensitivity}`) })
  return (
    <View className="gap-2 rounded-2xl bg-neutral-100 p-4 dark:bg-neutral-900">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-lg font-bold text-foreground">{name}</Text>
        <View accessibilityLabel={t(v.labelKey)} className={`flex-row items-center gap-1 rounded-full px-3 py-1 ${v.bgClass}`}>
          <Ionicons color={v.color} name={v.icon} size={18} />
          <Text className={`font-semibold ${v.textClass}`}>{t(v.labelKey)}</Text>
        </View>
      </View>
      <Text className="text-muted">{params}</Text>
      {g.savedUsd !== null ? <Text className="text-foreground">{t('guard.saved', { usd: formatUsd(g.savedUsd) })}</Text> : null}
      {g.status === 'NEEDS_RESIGN' ? <Text className={v.textClass}>{t('guard.resign_hint')}</Text> : null}
      {canCancel(g) ? (
        <>
          <Text className="text-muted">{t('guard.cancel_hint')}</Text>
          <Pressable
            accessibilityLabel={`${t('guard.cancel')}: ${name}`}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            className="items-center rounded-xl bg-neutral-300 p-3 dark:bg-neutral-700"
            disabled={busy}
            onPress={onCancel}
          >
            <Text className="font-semibold text-foreground">{t('guard.cancel')}</Text>
          </Pressable>
        </>
      ) : null}
    </View>
  )
}

/** Вкладка «Щиты» §4.9: статусы Guard, отмена одной подписью, «Выйти из всех защищённых». */
export function ShieldsScreen() {
  const { account, busy: connecting, connect } = useWalletSession()
  const net = useNet()
  const guards = useGuards()
  const { sign, cancel, exitAll } = useGuardActions()
  const list = guards.data?.guards ?? []
  const declined = sign.isError && isSignDeclined(sign.error)
  const failed = sign.isError && !isWalletCanceled(sign.error) && !declined
  const confirmExit = () =>
    Alert.alert(t('guard.exit_all_title'), t('guard.exit_all_confirm'), [
      { text: t('guard.exit_all_no'), style: 'cancel' },
      { text: t('guard.exit_all'), style: 'destructive', onPress: exitAll },
    ])

  if (!account) {
    return (
      <View className="gap-3">
        <Text className="text-foreground">{t('guard.connect_first')}</Text>
        <Pressable accessibilityRole="button" className="items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white" disabled={connecting} onPress={() => void connect()}>
          <Text className="font-bold text-white dark:text-black">{t('wallet.connect')}</Text>
        </Pressable>
      </View>
    )
  }

  return (
    <View className="gap-4">
      {guards.isPending ? <ActivityIndicator accessibilityLabel={t('overlay.loading')} /> : null}
      {guards.isError ? <Text className="text-foreground">{t('guard.error')}</Text> : null}
      {guards.isSuccess && !list.length ? <Text className="text-muted">{t('guard.empty')}</Text> : null}
      {list.map((g) => <GuardRow busy={sign.isPending} g={g} key={`${net}${g.id}`} onCancel={() => cancel(g.id)} />)}

      {hasProtected(list) ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: sign.isPending }}
          className={`items-center rounded-2xl p-4 ${sign.isPending ? 'bg-neutral-300 dark:bg-neutral-700' : 'bg-red-700'}`}
          disabled={sign.isPending}
          onPress={confirmExit}
        >
          <Text className="text-base font-bold text-white">{t('guard.exit_all')}</Text>
        </Pressable>
      ) : null}

      {sign.isPending ? <Text className="text-muted">{t('trade.signing')}</Text> : null}
      {declined ? <Text className="text-muted">{t('trade.declined')}</Text> : null}
      {failed ? <Text className="text-red-700 dark:text-red-400">{t('trade.failed_msg', { msg: formatError(sign.error) })}</Text> : null}
      {sign.data ? <Text className="text-foreground">{t(outcomeKey(sign.data))}</Text> : null}
    </View>
  )
}
