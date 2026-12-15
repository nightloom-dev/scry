import type { ReactNode } from 'react'
import { Pressable, View } from 'react-native'

import { Icon } from '@/lib/ui/icons'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'

/** Settings section: a label (+ an action on the right) and the content. */
export function Section({ title, right, children, testID }: { title: string; right?: ReactNode; children: ReactNode; testID?: string }) {
  return (
    <View style={{ marginTop: space[6] }} testID={testID}>
      <View style={{ alignItems: 'center', flexDirection: 'row', height: 16, justifyContent: 'space-between' }}>
        <Text accessibilityRole="header" tone="inkFaint" variant="label">{title}</Text>
        {right}
      </View>
      <View style={{ marginTop: space[2] }}>{children}</View>
    </View>
  )
}


/** Settings row. Without onPress it is not interactive and has no chevron. At least 52 dp: it grows with a wrapped label or a large font scale. */
export function ValueRow({ label, value, onPress, valueTestID, testID, accessibilityLabel }: { label: string; value?: string; onPress?: () => void; valueTestID?: string; testID?: string; accessibilityLabel?: string }) {
  const body = (
    <>
      <Text style={{ flex: 1 }}>{label}</Text>
      {value ? <Text testID={valueTestID} tone="inkMuted" variant="data">{value}</Text> : null}
      {onPress ? <Icon name="chevron" size={16} tone="inkFaint" /> : null}
    </>
  )
  const style = { alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], minHeight: 52, paddingVertical: space[3] } as const
  return onPress ? (
    <Pressable accessibilityLabel={accessibilityLabel ?? (value ? `${label}, ${value}` : label)} accessibilityRole="button" onPress={onPress} style={style} testID={testID}>{body}</Pressable>
  ) : (
    <View accessible style={style} testID={testID}>{body}</View>
  )
}
