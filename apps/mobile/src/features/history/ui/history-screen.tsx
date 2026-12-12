import { useRouter } from 'expo-router'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'

import { IncidentSummary } from '@/features/incident/ui/incident-screen'
import { useIncidents } from '@/features/incident/data-access/use-incident'
import { t } from '@/lib/i18n'
import { missedCalls, sortIncidents } from '../util/history'

/** History §4.5: голосовая почта (пропущенные звонки) и инциденты; проверки/квитанции — когда появится маршрут списка проверок. */
export function HistoryScreen() {
  const router = useRouter()
  const { data, isLoading, isError } = useIncidents()
  if (isLoading) return <ActivityIndicator />
  if (isError || !data) return <Text className="text-foreground">{t('history.error')}</Text>

  const voicemail = missedCalls(data.incidents)
  const list = sortIncidents(data.incidents.filter((i) => i.call !== 'missed'))
  const open = (id: string) => router.push({ pathname: '/incident/[id]', params: { id } })
  return (
    <View className="gap-6">
      <Text className="text-muted">{t('history.checks_soon')}</Text>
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
      {voicemail.length > 0 && list.length === 0 ? null : (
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
      )}
    </View>
  )
}
