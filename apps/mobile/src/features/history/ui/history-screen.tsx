import { useRouter } from 'expo-router'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'

import { IncidentSummary } from '@/features/incident/ui/incident-screen'
import { useIncidents } from '@/features/incident/data-access/use-incident'
import { useReceipts } from '@/features/receipt/data-access/use-receipts'
import { ellipsify } from '@/features/wallet/util/ellipsify'
import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'
import { missedCalls, sortIncidents } from '../util/history'

function Receipts() {
  const router = useRouter()
  const receipts = useReceipts().data ?? []
  return (
    <View className="gap-3">
      <Text className="text-base font-semibold text-foreground">{t('history.receipts')}</Text>
      {receipts.length === 0 ? <Text className="text-muted">{t('history.no_receipts')}</Text> : null}
      {receipts.map((r) => (
        <Pressable
          accessibilityRole="button"
          className="rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900"
          key={r.hash}
          onPress={() => router.push({ pathname: '/receipt/[hash]', params: { hash: r.hash } })}
          testID="history-receipt-item"
        >
          <Text className="text-foreground">{t('history.receipt_item', { level: t(LEVEL_VIEW[r.payload.level].labelKey), score: r.payload.score })}</Text>
          <Text className="text-xs text-muted">{`${ellipsify(r.payload.mint, 4)} · ${new Date(r.payload.issuedAt).toLocaleString()}`}</Text>
        </Pressable>
      ))}
    </View>
  )
}

/** History §4.5: сохранённые квитанции (локально), голосовая почта и инциденты; квитанции не зависят от загрузки инцидентов. */
export function HistoryScreen() {
  const router = useRouter()
  const { data, isLoading, isError } = useIncidents()
  const open = (id: string) => router.push({ pathname: '/incident/[id]', params: { id } })
  const voicemail = data ? missedCalls(data.incidents) : []
  const list = data ? sortIncidents(data.incidents.filter((i) => i.call !== 'missed')) : []
  return (
    <View className="gap-6">
      <Receipts />
      {isLoading ? <ActivityIndicator /> : null}
      {!isLoading && (isError || !data) ? <Text className="text-foreground">{t('history.error')}</Text> : null}
      {voicemail.length > 0 ? (
        <View className="gap-3" testID="history-voicemail">
          <Text className="text-base font-semibold text-foreground">{t('history.voicemail')}</Text>
          {voicemail.map((i) => (
            <Pressable
              accessibilityRole="button"
              className="rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900"
              key={i.id}
              onPress={() => open(i.id)}
              testID="history-voicemail-item"
            >
              <IncidentSummary incident={i} />
            </Pressable>
          ))}
        </View>
      ) : null}
      {data && !(voicemail.length > 0 && list.length === 0) ? (
        <View className="gap-3">
          <Text className="text-base font-semibold text-foreground">{t('history.incidents')}</Text>
          {list.length === 0 ? <Text className="text-muted">{t('history.empty')}</Text> : null}
          {list.map((i) => (
            <Pressable
              accessibilityRole="button"
              className="rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900"
              key={i.id}
              onPress={() => open(i.id)}
            >
              <IncidentSummary incident={i} />
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  )
}
