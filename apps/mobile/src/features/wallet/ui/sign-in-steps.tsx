import type { ReactNode } from 'react'
import { View } from 'react-native'

import { Blink } from '@/lib/ui/motion'
import { Icon } from '@/lib/ui/icons'
import { Text } from '@/lib/ui/text'
import { color, font, space } from '@/lib/ui/tokens'

export type SignStepMark = 'done' | 'active' | 'failed' | 'idle'

type Props = {
  n: string
  title: string
  /** Подпись под заголовком: mono label или, для адреса, mono data. */
  sub?: string
  subKind?: 'label' | 'data'
  mark: SignStepMark
  /** Заголовок приглушён (шаг ещё впереди). */
  dim?: boolean
  subTestID?: string
}

/** Строка шага входа (макеты ConnectSigning/ConnectDeclined): номер, заголовок + подпись, справа галочка / мигающий квадрат / крест. */
export function SignStepRow({ n, title, sub, subKind = 'label', mark, dim = false, subTestID }: Props) {
  return (
    <View style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[4], height: 60 }}>
      <Text style={{ width: 20 }} tone="inkFaint" variant="label">{n}</Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: font.semibold }} tone={dim ? 'inkFaint' : 'ink'}>{title}</Text>
        {sub ? (
          <Text numberOfLines={1} testID={subTestID} tone="inkMuted" variant={subKind === 'data' ? 'data' : 'label'} style={dim ? { color: color.inkFaint } : undefined}>{sub}</Text>
        ) : null}
      </View>
      <Mark mark={mark} />
    </View>
  )
}

function Mark({ mark }: { mark: SignStepMark }): ReactNode {
  if (mark === 'done') return <Icon name="check" />
  if (mark === 'failed') return <Icon name="close" />
  if (mark === 'active') {
    return (
      <Blink>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ backgroundColor: color.ink, height: 6, width: 6 }} />
      </Blink>
    )
  }
  return null
}

/** Список шагов с замыкающей линией. */
export function SignStepList({ children }: { children: ReactNode }) {
  return <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[6] }}>{children}</View>
}
