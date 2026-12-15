import { useRouter, type Href } from 'expo-router'
import { Pressable, View } from 'react-native'

import { t } from '@/lib/i18n'
import { Icon } from '@/lib/ui/icons'
import { Text } from '@/lib/ui/text'
import { color, radius, space } from '@/lib/ui/tokens'

/** Entry card for Sandbox/Drill (Judge and the Scan tab); `compact` drops the description and the time. */
export function ModeCard({ n, onPress, testID, compact }: { n: 'sandbox' | 'drill'; onPress: () => void; testID: string; compact: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => ({ backgroundColor: pressed ? color.bg200 : color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, padding: 20 })} testID={testID}>
      <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text tone="inkMuted" variant="label">{t(`judge.${n}.label`)}</Text>
        <Icon name="chevron" size={16} tone="inkFaint" />
      </View>
      <Text style={{ marginTop: space[2] }} variant="heading">{t(`judge.${n}.title`)}</Text>
      {compact ? null : (
        <>
          <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t(`judge.${n}.desc`)}</Text>
          <Text style={{ marginTop: space[3] }} tone="inkFaint" variant="bodySm">{t(`judge.${n}.time`)}</Text>
        </>
      )}
    </Pressable>
  )
}

/** Sandbox and Drill cards, testIDs `<prefix>-sandbox` / `<prefix>-drill`. */
export function ModeCards({ compact, prefix }: { compact: boolean; prefix: string }) {
  const router = useRouter()
  return (
    <View style={{ gap: space[3] }}>
      <ModeCard compact={compact} n="sandbox" onPress={() => router.push('/sandbox' as Href)} testID={`${prefix}-sandbox`} />
      <ModeCard compact={compact} n="drill" onPress={() => router.push('/drill' as Href)} testID={`${prefix}-drill`} />
    </View>
  )
}
