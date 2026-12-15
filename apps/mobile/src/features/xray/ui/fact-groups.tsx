import type { Fact } from '@scry/shared'
import { View } from 'react-native'

import { t } from '@/lib/i18n'
import { FactList, FactRow } from '@/lib/ui/fact-row'
import { factTone } from '@/lib/ui/controls-logic'
import { Text } from '@/lib/ui/text'
import { space } from '@/lib/ui/tokens'
import { factValue, groupFacts } from '../util/xray-card'

export const sourceText = (sources: Fact['sources']) => sources.map((s) => t('xray.source.line', { endpoint: s.endpoint, at: s.fetchedAt })).join('\n')

/** Data source rows of the screen (every number shows its source). */
export function SourceLines({ sources }: { sources: Fact['sources'] }) {
  return sources.map((s) => (
    <Text key={s.endpoint + s.fetchedAt} tone="inkFaint" variant="bodySm">{t('xray.source.line', { endpoint: s.endpoint, at: s.fetchedAt })}</Text>
  ))
}

/** Facts by group with an "i" source, shared by the token and wallet cards. */
export function FactGroups({ facts }: { facts: Fact[] }) {
  return groupFacts(facts).map((g) => (
    <View key={g.group} style={{ gap: space[1] }}>
      <Text variant="label">{t(g.titleKey)}</Text>
      <FactList>
        {g.facts.map((f) => {
          const value = factValue(f)
          return (
            <FactRow
              key={f.rule}
              label={t(f.title)}
              source={sourceText(f.sources)}
              severity={f.severity}
              tone={factTone(f.severity)}
              value={value ? t(value) : undefined}
            />
          )
        })}
      </FactList>
    </View>
  ))
}
