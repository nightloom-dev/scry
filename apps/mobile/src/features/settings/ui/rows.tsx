import type { ReactNode } from 'react'
import { Pressable, View } from 'react-native'

import { Icon } from '@/lib/ui/icons'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'

/** Секция настроек: подпись label (+ действие справа) и содержимое, отступы по макету (24 / 8). */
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

/** Список строк: линия 1 px сверху каждой строки и под последней. */
export function RowList({ children }: { children: ReactNode }) {
  return <View style={{ borderBottomColor: color.line, borderBottomWidth: 1 }}>{children}</View>
}

/** Строка 52 dp: подпись слева, значение mono и шеврон справа. Без onPress — не интерактивна и без шеврона. */
export function ValueRow({ label, value, onPress, valueTestID, testID }: { label: string; value?: string; onPress?: () => void; valueTestID?: string; testID?: string }) {
  const body = (
    <>
      <Text style={{ flex: 1 }}>{label}</Text>
      {value ? <Text testID={valueTestID} tone="inkMuted" variant="data">{value}</Text> : null}
      {onPress ? <Icon name="chevron" tone="inkFaint" /> : null}
    </>
  )
  const style = { alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], height: 52 } as const
  return onPress ? (
    <Pressable accessibilityLabel={value ? `${label}, ${value}` : label} accessibilityRole="button" onPress={onPress} style={style} testID={testID}>{body}</Pressable>
  ) : (
    <View accessible style={style} testID={testID}>{body}</View>
  )
}
