import type { Verdict } from '@scry/shared'
import { useEffect, useState } from 'react'
import { View } from 'react-native'

import { t } from '@/lib/i18n'
import { VerdictBadge } from '@/lib/ui/badge'
import { verdictBadge } from '@/lib/ui/badge-view'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'
import { ageSec, tickMs } from '../util/updated-note'
import { isProvisional, scoreNote, type XrayPhase } from '../util/xray-card'
import { MARKER_W, markerLeft, tickCount } from '../util/score-strip'

/** Полоса засечек 8 px снизу, маркер 2 px на score% (цвет — по уровню). Чисто декоративна (счёт уже озвучен). */
function TickStrip({ score, level, muted }: { score: number; level: Verdict['level']; muted: boolean }) {
  const [w, setW] = useState(0)
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: 20 }}>
      <View style={{ bottom: 0, flexDirection: 'row', height: 8, left: 0, overflow: 'hidden', position: 'absolute', right: 0 }}>
        {Array.from({ length: tickCount(w) }, (_, i) => (
          <View key={i} style={{ backgroundColor: color.lineStrong, height: 8, marginRight: 5, width: 1 }} />
        ))}
      </View>
      <View style={{ backgroundColor: color[muted ? 'inkMuted' : verdictBadge(level).fg], bottom: 0, left: markerLeft(score, w), position: 'absolute', top: 0, width: MARKER_W }} />
    </View>
  )
}

/** «Updated N s ago»: тикает только эта подпись (1 с до минуты, затем 30 с); таймер снимается при размонтировании. Текст не движение, reduced motion не мешает. */
function UpdatedNote({ asOf }: { asOf: string }) {
  // Часы, а не возраст, в state: при часах устройства позади сервера возраст держится на 0, а таймер всё равно перезаводится.
  const [now, setNow] = useState(Date.now)
  const age = ageSec(asOf, now)
  useEffect(() => {
    const id = setTimeout(() => setNow(Date.now()), tickMs(age))
    return () => clearTimeout(id)
  }, [now, age])
  return <Text style={{ flexShrink: 1, textAlign: 'right' }} tone="inkMuted" variant="label">{t('xray.refined', { ago: age })}</Text>
}

/** Verdict badge + note («Updated N s ago» / «Quick check · refining…»), score 56 mono, «Safety / 100», the «Computed by SCRY» plate and a tick strip. With a `phase` and no deep verdict yet the verdict is provisional: neutral «Checking» badge, muted score and marker, no age. */
export function ScoreBlock({ verdict, phase }: { verdict: Pick<Verdict, 'level' | 'score'> & { partial?: boolean; dataAsOf?: string }; phase?: XrayPhase }) {
  const provisional = isProvisional(phase)
  const note = scoreNote(verdict, phase)
  const scoreLabel = provisional
    ? t('xray.score_provisional', { score: verdict.score })
    : t('badge.score_label', { level: t(verdictBadge(verdict.level).labelKey), score: verdict.score }) + (note === 'xray.partial_done' ? `. ${t('xray.partial_done')}` : '')
  return (
    <View style={{ gap: space[3] }}>
      <View style={{ alignItems: 'center', columnGap: space[3], flexDirection: 'row', justifyContent: 'space-between', minHeight: 32 }}>
        <VerdictBadge checking={provisional} level={verdict.level} />
        {note === 'updated' ? <UpdatedNote asOf={verdict.dataAsOf!} /> : note ? <Text style={{ flexShrink: 1, textAlign: 'right' }} tone="inkMuted" variant="label">{t(note)}</Text> : null}
      </View>
      <View style={{ flexDirection: 'row', gap: space[4], minHeight: 56 }}>
        <Text accessibilityLabel={scoreLabel} accessibilityLiveRegion="polite" style={{ minWidth: 40 }} tone={provisional ? 'inkMuted' : 'ink'} variant="score">{verdict.score}</Text>
        <View style={{ flex: 1, justifyContent: 'space-between', minWidth: 0 }}>
          {/* Two nodes so «Computed by SCRY…» stays a separate element: e2e finds it by text. */}
          <View>
            {/* TalkBack already reads the scale in the score label. */}
            <Text accessibilityElementsHidden importantForAccessibility="no" tone="inkFaint" variant="label">{t('score.safety_scale')}</Text>
            <Text tone="inkFaint" variant="label">{t('attribution.computed_by_scry')}</Text>
          </View>
          <TickStrip level={verdict.level} muted={provisional} score={verdict.score} />
        </View>
      </View>
    </View>
  )
}
