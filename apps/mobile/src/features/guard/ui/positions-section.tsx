import Ionicons from '@expo/vector-icons/Ionicons'
import type { Verdict } from '@scry/shared'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'

import { ellipsify } from '@/features/wallet/util/ellipsify'
import { formatNum } from '@/lib/format'
import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'
import { usePositions } from '../data-access/use-positions'
import type { Position } from '../util/positions'

function Row({ p, name, verdict, loading }: { p: Position; name: string; verdict?: Verdict; loading?: boolean }) {
  const router = useRouter()
  const lv = verdict ? LEVEL_VIEW[verdict.level] : undefined
  return (
    <Pressable
      accessibilityLabel={`${t('shields.open_xray', { name })}, ${formatNum(p.amount)}${lv ? `, ${t(lv.labelKey)}` : `, ${t('shields.unrated')}`}`}
      accessibilityRole="button"
      className="flex-row items-center justify-between gap-2 rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900"
      onPress={() => router.push({ pathname: '/xray/token/[mint]', params: { mint: p.mint } })}
    >
      <View className="flex-1">
        <Text className="font-semibold text-foreground">{name}</Text>
        <Text className="text-muted">{formatNum(p.amount)}</Text>
      </View>
      {loading ? (
        <ActivityIndicator accessibilityLabel={t('overlay.loading')} />
      ) : (
        <View className={`flex-row items-center gap-1 rounded-full px-3 py-1 ${lv?.bgClass ?? 'bg-neutral-200 dark:bg-neutral-800'}`}>
          <Ionicons color={lv?.color ?? '#737373'} name={lv?.icon ?? 'help-circle'} size={18} />
          <Text className={`font-semibold ${lv?.textClass ?? 'text-muted'}`}>{lv ? t(lv.labelKey) : t('shields.unrated')}</Text>
        </View>
      )}
    </Pressable>
  )
}

/** Позиции кошелька с вердиктами и свёрнутый блок «спам/неоценённые» (§4.5). */
export function PositionsSection() {
  const { rated, spam, pending, tokens, isPending, isError } = usePositions()
  const [open, setOpen] = useState(false)
  const nameOf = (mint: string) => tokens[mint]?.symbol ?? ellipsify(mint, 4)
  return (
    <View className="gap-2" testID="shields-positions">
      <Text className="text-lg font-bold text-foreground">{t('shields.positions')}</Text>
      {isPending ? <ActivityIndicator accessibilityLabel={t('overlay.loading')} /> : null}
      {isError ? <Text className="text-foreground">{t('shields.positions_error')}</Text> : null}
      {!isPending && !isError && !rated.length && !spam.length && !pending.length ? <Text className="text-muted">{t('shields.positions_empty')}</Text> : null}
      {pending.map((p) => <Row key={p.mint} loading name={nameOf(p.mint)} p={p} />)}
      {rated.map((p) => <Row key={p.mint} name={nameOf(p.mint)} p={p} verdict={p.verdict} />)}
      {spam.length ? (
        <View className="gap-2" testID="shields-spam">
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} className="flex-row items-center gap-2 py-2" onPress={() => setOpen(!open)}>
            <Ionicons color="#737373" name={open ? 'chevron-down' : 'chevron-forward'} size={18} />
            <Text className="font-semibold text-foreground">{t('shields.spam', { n: spam.length })}</Text>
          </Pressable>
          {open ? spam.map((p) => <Row key={p.mint} name={nameOf(p.mint)} p={p} />) : null}
        </View>
      ) : null}
    </View>
  )
}
