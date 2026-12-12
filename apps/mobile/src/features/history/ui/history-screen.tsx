import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'

import { ComputedBySCRY } from '@/lib/attribution'
import { useIncidents } from '@/features/incident/data-access/use-incident'
import { incidentLevel } from '@/features/incident/util/incident'
import { useReceipts } from '@/features/receipt/data-access/use-receipts'
import { ellipsify, formatHm, formatShortDate, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Glyph } from '@/lib/ui/badge'
import { verdictBadge } from '@/lib/ui/badge-view'
import { FilterChips } from '@/lib/ui/controls'
import { Icon } from '@/lib/ui/icons'
import { EmptyState, ErrorState } from '@/lib/ui/states'
import { TabPage } from '@/lib/ui/tab-page'
import { Text } from '@/lib/ui/text'
import { color, font, space } from '@/lib/ui/tokens'
import { buildEntries, groupByDay, HISTORY_FILTERS, type HistoryEntry, type HistoryFilter } from '../util/history'

const OPTIONS = HISTORY_FILTERS.map((f) => ({ value: f, label: t(`history.filter.${f}`) }))

function dayLabel(day: string) {
  if (day === 'today' || day === 'yesterday') return t(`history.${day}`)
  const [y, m, d] = day.split('-').map(Number)
  return formatShortDate(new Date(y, m - 1, d))
}

/** Заголовок, подпись и иконка строки ленты — из данных контракта (инцидент, звонок, квитанция). */
function view(e: HistoryEntry) {
  if (e.kind === 'receipt') {
    const { level, mint, score } = e.receipt.payload
    return { title: `${ellipsify(mint, 4)} · ${t('history.receipt_item', { level: t(`xray.level.${level}`), score })}`, meta: t('history.kind.receipt'), level, phone: false }
  }
  const i = e.incident
  const symbol = i.symbol ?? i.mint.slice(0, 6)
  if (e.kind === 'voicemail') return { title: t('history.missed_call'), meta: `${t('history.kind.voicemail')} · ${symbol}`, level: incidentLevel(i.level), phone: true }
  const meta = [t('history.kind.incident'), i.drill ? t('incident.drill') : null, i.savedUsd === null ? null : t('history.saved', { usd: formatUsd(i.savedUsd) })]
  return { title: `${symbol} · ${t(i.headline)}`, meta: meta.filter(Boolean).join(' · '), level: incidentLevel(i.level), phone: false }
}

function Row({ e, onPress }: { e: HistoryEntry; onPress: () => void }) {
  const v = view(e)
  const b = verdictBadge(v.level)
  return (
    <Pressable
      accessibilityLabel={`${t(b.labelKey)}, ${v.title}, ${v.meta}, ${formatHm(new Date(e.at))}`}
      accessibilityRole="button"
      onPress={onPress}
      style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], minHeight: 60 }}
      testID={e.kind === 'voicemail' ? 'history-voicemail-item' : e.kind === 'receipt' ? 'history-receipt-item' : undefined}
    >
      <View style={{ alignItems: 'center', width: 20 }}>{v.phone ? <Icon name="phone" size={16} tone="inkMuted" /> : <Glyph shape={b.shape} tone={b.fg} />}</View>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={{ fontFamily: font.semibold }} variant="bodySm">{v.title}</Text>
        <Text numberOfLines={1} tone="inkFaint" variant="label">{v.meta}</Text>
      </View>
      <Text tone="inkMuted" variant="label">{formatHm(new Date(e.at))}</Text>
    </Pressable>
  )
}

/** History §4.5 по макету v2: чипы фильтров и лента по дням — инциденты, голосовая почта, квитанции; квитанции не зависят от загрузки инцидентов. */
export function HistoryScreen() {
  const router = useRouter()
  const [filter, setFilter] = useState<HistoryFilter>('all')
  const { data, isLoading, isError, refetch } = useIncidents()
  const receipts = useReceipts().data ?? []
  const open = (e: HistoryEntry) => router.push(e.kind === 'receipt' ? { pathname: '/receipt/[hash]', params: { hash: e.id } } : { pathname: '/incident/[id]', params: { id: e.id } })
  const groups = groupByDay(buildEntries(data?.incidents ?? [], receipts, filter), new Date())
  const needsIncidents = filter !== 'receipts'
  const failed = needsIncidents && !isLoading && (isError || !data)
  return (
    <TabPage title={t('screen.history.title')}>
      <View style={{ marginTop: space[2] }}>
        <FilterChips label={t('screen.history.title')} onChange={setFilter} options={OPTIONS} testID="history-filter" value={filter} />
      </View>
      {needsIncidents && isLoading ? <ActivityIndicator accessibilityLabel={t('overlay.loading')} color={color.ink} style={{ marginTop: space[3] }} /> : null}
      {failed ? (
        <View style={{ marginTop: space[3] }}>
          <ErrorState body={t('history.error_body')} onRetry={() => void refetch()} title={t('history.error')} />
        </View>
      ) : null}
      {!failed && !(needsIncidents && isLoading) && !groups.length ? <EmptyState body={t('history.empty_body')} title={t('history.empty')} /> : null}
      {groups.map((g, n) => (
        <View key={g.day}>
          <Text style={{ marginTop: n === 0 ? space[3] : 20 }} tone="inkFaint" variant="label">{dayLabel(g.day)}</Text>
          <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[2] }}>
            {g.entries.map((e) =>
              e.kind === 'voicemail' ? (
                <View key={e.id} testID="history-voicemail">
                  <Row e={e} onPress={() => open(e)} />
                </View>
              ) : (
                <Row e={e} key={e.id} onPress={() => open(e)} />
              ),
            )}
          </View>
        </View>
      ))}
      {groups.length ? (
        <View style={{ marginTop: space[4] }}>
          <ComputedBySCRY />
        </View>
      ) : null}
    </TabPage>
  )
}
