import Ionicons from '@expo/vector-icons/Ionicons'
import type { Fact } from '@scry/shared'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { t } from '@/lib/i18n'
import { groupFacts } from '../util/xray-card'

function FactRow({ fact }: { fact: Fact }) {
  const [open, setOpen] = useState(false)
  return (
    <View className="gap-1">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="flex-1 text-foreground">{t(fact.title)}</Text>
        <Pressable accessibilityLabel={t('xray.source.label')} accessibilityRole="button" hitSlop={8} onPress={() => setOpen(!open)}>
          <Ionicons color="#737373" name="information-circle-outline" size={20} />
        </Pressable>
      </View>
      {fact.detail ? <Text className="text-muted">{t(fact.detail)}</Text> : null}
      {open ? fact.sources.map((s) => (
        <Text className="text-xs text-muted" key={s.endpoint + s.fetchedAt}>
          {t('xray.source.line', { endpoint: s.endpoint, at: s.fetchedAt })}
        </Text>
      )) : null}
    </View>
  )
}

/** Строки источников данных экрана (§4.13: у каждого числа виден источник). */
export function SourceLines({ sources }: { sources: Fact['sources'] }) {
  return sources.map((s) => (
    <Text className="text-xs text-muted" key={s.endpoint + s.fetchedAt}>{t('xray.source.line', { endpoint: s.endpoint, at: s.fetchedAt })}</Text>
  ))
}

/** Факты по группам с источником «i» — общие для карточек токена и кошелька. */
export function FactGroups({ facts }: { facts: Fact[] }) {
  return groupFacts(facts).map((g) => (
    <View className="gap-3" key={g.group}>
      <Text className="text-base font-semibold text-foreground">{t(g.titleKey)}</Text>
      {g.facts.map((f) => <FactRow fact={f} key={f.rule} />)}
    </View>
  ))
}
