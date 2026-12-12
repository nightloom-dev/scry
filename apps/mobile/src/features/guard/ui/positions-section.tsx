import type { Guard } from '@scry/shared'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'

import { ellipsify, formatNum, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { GuardBadge, ScoreMark } from '@/lib/ui/badge'
import { VERDICT_BADGE } from '@/lib/ui/badge-view'
import { Icon } from '@/lib/ui/icons'
import { Text } from '@/lib/ui/text'
import { color, font, space } from '@/lib/ui/tokens'
import { canCancel } from '../util/guard'
import type { ShieldRow } from '../util/shield-rows'

type Names = (row: ShieldRow) => string | null
type Actions = { dead: (g: Guard) => boolean; onCancel: (g: Guard) => void; onResign: (g: Guard) => void }

const line = { borderTopColor: color.line, borderTopWidth: 1 } as const

function SectionLabel({ children, right }: { children: string; right?: string }) {
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', height: 16, justifyContent: 'space-between' }}>
      <Text tone="inkFaint" variant="label">{children}</Text>
      {right ? <Text tone="inkFaint" variant="label">{right}</Text> : null}
    </View>
  )
}

function Avatar({ letter }: { letter: string }) {
  return (
    <View style={{ alignItems: 'center', backgroundColor: color.bg200, borderColor: color.line, borderRadius: 18, borderWidth: 1, height: 36, justifyContent: 'center', width: 36 }}>
      <Text tone="inkMuted" variant="data">{letter}</Text>
    </View>
  )
}

function Row({ row, symbol, actions, scan }: { row: ShieldRow; symbol: string | null; actions?: Actions; scan?: boolean }) {
  const router = useRouter()
  const name = symbol ? `$${symbol}` : ellipsify(row.mint, 4)
  const open = () => router.push({ pathname: '/xray/token/[mint]', params: { mint: row.mint } })
  const g = row.guard
  const rating = row.level ? t(VERDICT_BADGE[row.level].labelKey) : t('level.unrated')
  const label = [t('shields.open_xray', { name }), row.amount !== null ? formatNum(row.amount) : null, row.value !== null ? formatUsd(row.value) : null, rating, g ? t(`guard.status.${g.status}`) : null].filter(Boolean).join(', ')
  const dead = g ? !!actions?.dead(g) : false
  return (
    <View style={line}>
      <Pressable accessibilityLabel={label} accessibilityRole="button" onPress={open} style={{ alignItems: 'center', flexDirection: 'row', gap: space[3], height: 72 }}>
        <Avatar letter={(symbol ?? row.mint).charAt(0).toUpperCase()} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ fontFamily: font.semibold }}>{name}</Text>
          {row.pending ? null : row.level && row.score !== null ? <ScoreMark level={row.level} score={row.score} /> : scan ? <Text tone="inkFaint" variant="label">{t('shields.not_rated_yet')}</Text> : null}
        </View>
        {row.pending ? (
          <ActivityIndicator accessibilityLabel={t('overlay.loading')} color={color.inkFaint} />
        ) : (
          <View style={{ alignItems: 'flex-end', gap: space[1] }}>
            <Text variant="data">{formatUsd(row.value)}</Text>
            {g ? <View style={{ alignSelf: 'flex-end' }}><GuardBadge status={g.status} /></View> : null}
          </View>
        )}
        {scan ? <Button label={t('shields.scan')} onPress={open} small variant="secondary" /> : null}
      </Pressable>
      {g && actions && canCancel(g) ? (
        <View style={{ gap: space[1], paddingBottom: space[3] }}>
          <View style={{ alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
            {g.status === 'NEEDS_RESIGN' ? <Button accessibilityLabel={`${t('guard.resign')}: ${name}`} disabled={dead} label={t('guard.resign')} onPress={() => actions.onResign(g)} small variant="secondary" /> : null}
            <Button accessibilityLabel={`${t('guard.cancel')}: ${name}`} disabled={dead} label={t('guard.cancel')} onPress={() => actions.onCancel(g)} small variant="text" />
          </View>
          <Text tone="inkFaint" variant="bodySm">{t('guard.cancel_hint')}</Text>
        </View>
      ) : null}
    </View>
  )
}

type Props = {
  rows: ShieldRow[]
  notRated: ShieldRow[]
  hidden: ShieldRow[]
  symbolOf: Names
  actions: Actions
}

/** Позиции кошелька: Guard-строки с вердиктом и суммой, «Not rated» со Scan и свёрнутый «Spam» (макет Shields, §4.5). */
export function PositionsSection({ rows, notRated, hidden, symbolOf, actions }: Props) {
  const [open, setOpen] = useState(false)
  return (
    <View testID="shields-positions">
      {rows.length ? (
        <View style={{ marginTop: space[6] }}>
          <SectionLabel right={t('shields.columns')}>{t('shields.positions')}</SectionLabel>
          <View style={{ marginTop: space[2] }}>
            {rows.map((r) => <Row actions={actions} key={r.guard?.id ?? r.mint} row={r} symbol={symbolOf(r)} />)}
          </View>
        </View>
      ) : null}
      {notRated.length ? (
        <View style={{ marginTop: 20 }}>
          <SectionLabel>{t('shields.not_rated')}</SectionLabel>
          <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[2] }}>
            {notRated.map((r) => <Row key={r.mint} row={r} scan symbol={symbolOf(r)} />)}
          </View>
        </View>
      ) : null}
      {hidden.length ? (
        <View style={{ marginTop: 20 }} testID="shields-spam">
          <SectionLabel>{t('shields.spam_title')}</SectionLabel>
          <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[2] }}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={{ ...line, alignItems: 'center', flexDirection: 'row', gap: space[3], height: 52 }}>
              <Text style={{ flex: 1 }}>{t('shields.spam', { n: hidden.length })}</Text>
              <View style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}>
                <Icon name="chevron" size={16} tone="inkFaint" />
              </View>
            </Pressable>
            {open ? hidden.map((r) => <Row key={r.mint} row={r} symbol={symbolOf(r)} />) : null}
          </View>
        </View>
      ) : null}
    </View>
  )
}
