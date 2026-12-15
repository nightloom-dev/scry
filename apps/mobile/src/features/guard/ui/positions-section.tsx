import type { Guard } from '@scry/shared'
import { useRouter } from 'expo-router'
import { type ReactNode, useState } from 'react'
import { Pressable, View } from 'react-native'

import { ellipsify, formatNum, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { GuardBadge, ScoreMark } from '@/lib/ui/badge'
import { VERDICT_BADGE } from '@/lib/ui/badge-view'
import { Icon } from '@/lib/ui/icons'
import { Bone, SkeletonRegion } from '@/lib/ui/skeleton'
import { PendingExplorerLink } from '@/features/wallet/ui/pending-explorer-link'
import { SignStatus } from '@/features/wallet/ui/sign-status'
import { Text } from '@/lib/ui/text'
import { color, font, space } from '@/lib/ui/tokens'
import { canCancel } from '../util/guard'
import { canArm, canSell, type ShieldRow } from '../util/shield-rows'

type Names = (row: ShieldRow) => string | null
type Actions = {
  dead: (g: Guard) => boolean
  /** Selling or arming a position without a Guard is disabled while another action or signature is in flight. */
  deadMint: (mint: string) => boolean
  /** The network supports exit/guard prepare (mainnet answers 501), so Sell/Arm are hidden without it. */
  canAct: boolean
  /** The token supports Guard (X-Ray token.guardSupported). */
  armable: (mint: string) => boolean | undefined
  /** Signature for this mint is sent and its outcome is not on screen. */
  lockOf: (mint: string) => { signatures: string[]; cluster: 'devnet' | 'mainnet' } | undefined
  onCancel: (g: Guard) => void
  onResign: (g: Guard) => void
  onSell: (mint: string) => void
  onArm: (mint: string) => void
}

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

/** Section label and rows with the same lines and minimum height as the loaded positions. */
export function PositionsSkeleton() {
  return (
    <SkeletonRegion style={{ marginTop: space[6] }} testID="shields-positions-skeleton">
      <View style={{ height: 16, justifyContent: 'center' }}><Bone w={96} /></View>
      <View style={{ marginTop: space[2] }}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ ...line, alignItems: 'center', flexDirection: 'row', gap: space[3], minHeight: 72, paddingVertical: space[2] }}>
            <Bone h={36} round w={36} />
            <View style={{ flex: 1, gap: space[1] }}><Bone h={16} w="40%" /><Bone w="30%" /></View>
            <Bone h={16} w={56} />
          </View>
        ))}
      </View>
    </SkeletonRegion>
  )
}

function Row({ row, symbol, actions, scan }: { row: ShieldRow; symbol: string | null; actions?: Actions; scan?: boolean }) {
  const router = useRouter()
  const short = ellipsify(row.mint)
  const known = !!symbol
  // While the verdict loads the symbol may be missing; do not flash "Unknown".
  const name = known ? `$${symbol}` : row.pending ? short : t('shields.unknown', { mint: short })
  const open = () => router.push({ pathname: '/xray/token/[mint]', params: { mint: row.mint } })
  const g = row.guard
  const rating = row.level ? t(VERDICT_BADGE[row.level].labelKey) : t('level.unrated')
  const label = [t('shields.open_xray', { name }), row.amount !== null ? formatNum(row.amount) : null, row.value !== null ? formatUsd(row.value) : null, rating, g ? t(`guard.status.${g.status}`) : null].filter(Boolean).join(', ')
  const dead = g ? !!actions?.dead(g) : false
  const lock = actions?.lockOf(row.mint)
  const sell = !!actions?.canAct && canSell(row)
  const arm = sell && canArm(row, actions?.armable(row.mint))
  const sellBtn = actions ? <Button accessibilityLabel={t('shields.sell_a11y', { name })} danger={row.level === 'DANGER'} disabled={actions.deadMint(row.mint)} key="sell" label={t('shields.sell')} onPress={() => actions.onSell(row.mint)} testID={`shields-sell-${row.mint}`} variant="secondary" /> : null
  const armBtn = actions && arm ? <Button accessibilityLabel={t('shields.arm_a11y', { name })} disabled={actions.deadMint(row.mint)} key="arm" label={t('shields.arm')} onPress={() => actions.onArm(row.mint)} testID={`shields-arm-${row.mint}`} variant="secondary" /> : null
  // DANGER: Sell first (red). CAUTION: Arm first, Sell neutral.
  const chips = (
    <View style={{ alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
      {sell ? (row.level === 'CAUTION' ? [armBtn, sellBtn] : [sellBtn, armBtn]) : null}
      {g && actions && canCancel(g) ? (
        <>
          {g.status === 'NEEDS_RESIGN' ? <Button accessibilityLabel={t('shields.resign_a11y', { name })} disabled={dead} label={t('guard.resign')} onPress={() => actions.onResign(g)} small variant="secondary" /> : null}
          <Button accessibilityLabel={t('shields.cancel_a11y', { name })} disabled={dead} label={t('guard.cancel')} onPress={() => actions.onCancel(g)} small variant="secondary" />
        </>
      ) : null}
    </View>
  )
  return (
    <View style={line}>
      <Pressable accessibilityLabel={label} accessibilityRole="button" onPress={open} style={{ alignItems: 'center', flexDirection: 'row', gap: space[3], minHeight: 72, paddingVertical: space[2] }}>
        <Avatar letter={known ? symbol!.charAt(0).toUpperCase() : '?'} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={2} style={{ fontFamily: font.semibold }}>{name}</Text>
          {row.pending ? null : row.level && row.score !== null ? <ScoreMark level={row.level} score={row.score} /> : scan ? <Text tone="inkFaint" variant="label">{t('shields.not_rated_yet')}</Text> : null}
        </View>
        {row.pending ? (
          <View style={{ alignItems: 'flex-end', gap: space[1] }}><Bone h={16} w={56} /></View>
        ) : (
          <View style={{ alignItems: 'flex-end', gap: space[1] }}>
            <Text variant="data">{formatUsd(row.value)}</Text>
            {g ? <View style={{ alignSelf: 'flex-end' }}><GuardBadge status={g.status} /></View> : null}
          </View>
        )}
        {scan ? <Button label={t('shields.scan')} onPress={open} small variant="secondary" /> : null}
      </Pressable>
      {actions ? (
        <View style={{ gap: space[2], paddingBottom: sell || (g && canCancel(g)) || lock ? space[3] : 0 }}>
          {chips}
          {lock ? (
            <SignStatus body={t('sign.sent_body')} kind="sent" title={t('sign.sent_title')}>
              <PendingExplorerLink lock={lock} />
            </SignStatus>
          ) : null}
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
  /** Below the positions list: "Sell N protected" and the rest (the Red Phone card). */
  footer?: ReactNode
}

/** Wallet positions: Guard rows with verdict and amount, "Not rated" with Scan, and a collapsed "Spam". */
export function PositionsSection({ rows, notRated, hidden, symbolOf, actions, footer }: Props) {
  const [open, setOpen] = useState(false)
  return (
    <View testID="shields-positions">
      {rows.length ? (
        <View style={{ marginTop: space[6] }}>
          <SectionLabel right={t('shields.columns')}>{t('shields.positions')}</SectionLabel>
          {/* Mainnet has no exit/guard prepare: DANGER rows show no actions, so say why once. */}
          {!actions.canAct && rows.some((r) => r.level === 'DANGER') ? <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t('shields.mainnet_note')}</Text> : null}
          <View style={{ marginTop: space[2] }}>
            {rows.map((r) => <Row actions={actions} key={r.guard?.id ?? r.mint} row={r} symbol={symbolOf(r)} />)}
          </View>
          {footer}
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
