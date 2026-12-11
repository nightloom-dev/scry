import Ionicons from '@expo/vector-icons/Ionicons'
import type { Incident, IncidentDetail } from '@scry/shared'
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native'
import Svg, { Polyline } from 'react-native-svg'

import { LEVEL_VIEW } from '@/features/xray/util/xray-card'
import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { formatPrice, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useIncident } from '../data-access/use-incident'
import { chartChangePct, chartPoints, explorerTxUrl, incidentLevel, sortEvents } from '../util/incident'

const W = 300, H = 120

/** Простой SVG-график цены (ponytail: victory-native, если понадобятся оси и жесты). */
function PriceChart({ chart, color }: { chart: IncidentDetail['chart']; color: string }) {
  const pts = chartPoints(chart)
  if (!pts.length) return <Text className="text-muted">{t('incident.chart_empty')}</Text>
  const change = chartChangePct(chart)
  return (
    <View className="gap-1">
      <Svg accessibilityLabel={t('incident.chart')} height={H} viewBox={`0 0 ${W} ${H}`} width="100%">
        <Polyline fill="none" points={pts.map((p) => `${p.x * W},${p.y * (H - 4) + 2}`).join(' ')} stroke={color} strokeWidth={2} />
      </Svg>
      <Text className="text-xs text-muted">
        {formatPrice(chart[0]![1])} {'->'} {formatPrice(chart[chart.length - 1]![1])}
        {change !== null ? ` (${change > 0 ? '+' : ''}${change}%)` : ''}
      </Text>
    </View>
  )
}

/** Заголовок инцидента: уровень (цвет+текст+иконка), статус, звонок. Общий для экрана и строки History. */
export function IncidentSummary({ incident }: { incident: Incident }) {
  const lv = LEVEL_VIEW[incidentLevel(incident.level)]
  return (
    <View className="gap-1">
      <View accessibilityLabel={t('incident.level', { n: incident.level })} className="flex-row items-center gap-2">
        <Ionicons color={lv.color} name={lv.icon} size={24} />
        <Text className={`font-bold ${lv.textClass}`}>{t('incident.level', { n: incident.level })}</Text>
        {incident.drill ? <Text className="text-xs font-semibold text-muted">{t('incident.drill')}</Text> : null}
      </View>
      <Text className="text-lg font-bold text-foreground">{incident.symbol ?? incident.mint.slice(0, 6)}: {t(incident.headline)}</Text>
      <Text className="text-muted">
        {t(`incident.status.${incident.status}`)}
        {incident.call ? ` · ${t(`incident.call.${incident.call}`)}` : ''}
      </Text>
    </View>
  )
}

export function IncidentScreen({ id }: { id: string }) {
  const { data, isLoading } = useIncident(id)
  if (isLoading) return <ActivityIndicator />
  if (!data) return <Text className="text-foreground">{t('incident.error')}</Text>

  const lv = LEVEL_VIEW[incidentLevel(data.level)]
  return (
    <View className="gap-6">
      <View className={`gap-2 rounded-2xl p-4 ${lv.bgClass}`}>
        <IncidentSummary incident={data} />
        {data.savedUsd !== null ? (
          <View className="gap-1">
            <Text className="text-xl font-extrabold text-foreground">{t('incident.saved', { usd: formatUsd(data.savedUsd) })}</Text>
            <ComputedBySCRY />
          </View>
        ) : null}
      </View>

      <View className="gap-2">
        <Text className="text-base font-semibold text-foreground">{t('incident.chart')}</Text>
        <PriceChart chart={data.chart} color={lv.color} />
        <CoinGeckoAttribution variant="badge" />
      </View>

      {data.executionTx ? (
        <View className="gap-1">
          <Text className="text-base font-semibold text-foreground">{t('incident.tx')}</Text>
          <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(explorerTxUrl(data.executionTx!, data.cluster))}>
            <Text className="text-blue-600 underline dark:text-blue-400">{t('incident.explorer')}</Text>
          </Pressable>
        </View>
      ) : null}

      <View className="gap-3">
        <Text className="text-base font-semibold text-foreground">{t('incident.timeline')}</Text>
        {sortEvents(data.events).map((e, i) => (
          <View className="gap-0.5" key={`${e.at}-${i}`}>
            <Text className="text-xs text-muted">{new Date(e.at).toLocaleTimeString()}</Text>
            <Text className="text-foreground">{t(e.text)}</Text>
            {e.tx ? (
              <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(explorerTxUrl(e.tx!, data.cluster))}>
                <Text className="text-xs text-blue-600 underline dark:text-blue-400">{t('incident.explorer')}</Text>
              </Pressable>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  )
}
