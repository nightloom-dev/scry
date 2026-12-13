import type { Fact } from '@scry/shared'
import { View } from 'react-native'

import { CoinGeckoAttribution } from '@/lib/attribution'
import { t } from '@/lib/i18n'
import { Text } from '@/lib/ui/text'
import { space } from '@/lib/ui/tokens'
import { FactGroups } from './fact-groups'

/** «Кто на другой стороне» (TokenCard): заголовок секции с inline-атрибуцией CoinGecko справа и факты по группам. */
export function FactsSection({ facts }: { facts: Fact[] }) {
  return (
    <View style={{ gap: space[4] }}>
      <View style={{ alignItems: 'center', columnGap: space[3], flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', minHeight: 16, rowGap: space[2] }}>
        <Text tone="inkFaint" variant="label">{t('xray.facts.title')}</Text>
        <CoinGeckoAttribution variant="inline" />
      </View>
      <FactGroups facts={facts} />
    </View>
  )
}
