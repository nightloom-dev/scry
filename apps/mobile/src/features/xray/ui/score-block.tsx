import type { Verdict } from '@scry/shared'
import { useState } from 'react'
import { View } from 'react-native'

import { t } from '@/lib/i18n'
import { VerdictBadge } from '@/lib/ui/badge'
import { verdictBadge } from '@/lib/ui/badge-view'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'
import { MARKER_W, markerLeft, tickCount } from '../util/score-strip'

/** Полоса засечек 8 px снизу, маркер 2 px на score% (цвет — по уровню). Чисто декоративна (счёт уже озвучен). */
function TickStrip({ score, level }: { score: number; level: Verdict['level'] }) {
  const [w, setW] = useState(0)
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: 20 }}>
      <View style={{ bottom: 0, flexDirection: 'row', height: 8, left: 0, overflow: 'hidden', position: 'absolute', right: 0 }}>
        {Array.from({ length: tickCount(w) }, (_, i) => (
          <View key={i} style={{ backgroundColor: color.lineStrong, height: 8, marginRight: 5, width: 1 }} />
        ))}
      </View>
      <View style={{ backgroundColor: color[verdictBadge(level).fg], bottom: 0, left: markerLeft(score, w), position: 'absolute', top: 0, width: MARKER_W }} />
    </View>
  )
}

/** Бейдж вердикта + пометка «уточнено/быстрая проверка», счёт 56 mono, «/ 100 · Computed by SCRY…» и полоса засечек. */
export function ScoreBlock({ verdict, refined = false, refining = false }: { verdict: Pick<Verdict, 'level' | 'score'> & { partial?: boolean }; refined?: boolean; refining?: boolean }) {
  const note = verdict.partial ? t(refining ? 'xray.partial' : 'xray.partial_done') : refined ? t('xray.refined') : null
  return (
    <View style={{ gap: space[3] }}>
      <View style={{ alignItems: 'center', flexDirection: 'row', height: 24, justifyContent: 'space-between' }}>
        <VerdictBadge level={verdict.level} />
        {note ? <Text tone="inkMuted" variant="label">{note}</Text> : null}
      </View>
      <View style={{ flexDirection: 'row', gap: space[4], minHeight: 56 }}>
        <Text accessibilityLabel={t('badge.score_label', { level: t(verdictBadge(verdict.level).labelKey), score: verdict.score })} style={{ minWidth: 40 }} variant="score">{verdict.score}</Text>
        <View style={{ flex: 1, justifyContent: 'space-between', minWidth: 0 }}>
          {/* Два узла, чтобы «Computed by SCRY…» был отдельным элементом (e2e AC-9 ищет его по тексту). */}
          <View>
            {/* Шкалу TalkBack уже читает в подписи числа («safety N of 100»). */}
            <Text accessibilityElementsHidden importantForAccessibility="no" tone="inkFaint" variant="label">{t('score.safety_scale')}</Text>
            <Text tone="inkFaint" variant="label">{t('attribution.computed_by_scry')}</Text>
          </View>
          <TickStrip level={verdict.level} score={verdict.score} />
        </View>
      </View>
    </View>
  )
}
