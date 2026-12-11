import { Text, View } from 'react-native'
import Svg, { Polyline } from 'react-native-svg'

import { chartView } from '@/lib/chart'
import { formatPct, formatPrice } from '@/lib/format'
import { t } from '@/lib/i18n'

const W = 300, H = 120

/** Простой SVG-график цены (ponytail: victory-native, если понадобятся оси и жесты). */
export function PriceChart({ chart, color }: { chart: [number, number][]; color: string }) {
  const { points: pts, first, last, changePct } = chartView(chart)
  if (!pts.length) return <Text className="text-muted">{t('chart.empty')}</Text>
  return (
    <View className="gap-1">
      <Svg accessibilityLabel={t('chart.label')} height={H} viewBox={`0 0 ${W} ${H}`} width="100%">
        <Polyline fill="none" points={pts.map((p) => `${p.x * W},${p.y * (H - 4) + 2}`).join(' ')} stroke={color} strokeWidth={2} />
      </Svg>
      <Text className="text-xs text-muted">
        {formatPrice(first)} {'->'} {formatPrice(last)}
        {changePct !== null ? ` (${formatPct(changePct)})` : ''}
      </Text>
    </View>
  )
}
