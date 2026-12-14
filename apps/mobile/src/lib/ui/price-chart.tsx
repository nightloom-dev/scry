import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Polyline } from 'react-native-svg';

import { chartLine, chartView } from '../chart';
import { formatPct } from '../format';
import { t } from '../i18n';

import { Text } from './text';
import { color, space } from './tokens';

/** The line is drawn below the caption row: label row (16) + gap. */
const top = space[4] + space[1];

/** Price chart: ink line 1.5, caption and period change top left, bottom line in `line`. */
export function PriceChart({ chart, label, height = 120, value, valueTone }: { chart: [number, number][]; label: string; height?: number; value?: string; valueTone?: keyof typeof color }) {
  const [w, setW] = useState(0);
  const { points, changePct } = chartView(chart);
  if (!points.length) return <Text tone="inkFaint" variant="bodySm">{t('chart.empty')}</Text>;
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ borderBottomColor: color.line, borderBottomWidth: 1, height }}>
      {w > 0 ? (
        <Svg accessibilityLabel={t('chart.label')} height={height - top} style={{ left: 0, position: 'absolute', top }} width={w}>
          <Polyline fill="none" points={chartLine(points, w, height - top)} stroke={color.ink} strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} />
        </Svg>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space[3], left: 0, position: 'absolute', top: 0 }}>
        <Text tone="inkFaint" variant="label">{label}</Text>
        {value !== undefined ? <Text tone={valueTone ?? 'ink'} variant="label">{value}</Text> : changePct !== null ? <Text tone={changePct < 0 ? 'danger' : 'ink'} variant="label">{formatPct(changePct)}</Text> : null}
      </View>
    </View>
  );
}
