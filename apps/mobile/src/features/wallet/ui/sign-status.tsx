import type { ReactNode } from 'react'
import { View } from 'react-native'

import { t } from '@/lib/i18n'
import { Glyph } from '@/lib/ui/badge'
import { BlinkDot, ScanLine } from '@/lib/ui/motion'
import { Text } from '@/lib/ui/text'
import { color, radius, space } from '@/lib/ui/tokens'

/** Состояния подписи (SignStates): ожидание кошелька, отправлено, статус неизвестен. Ошибку рисует `SignErrorText`. */
export type SignKind = 'waiting' | 'sent' | 'unknown'

/** Карточка состояния: метка (Blink или caution-треугольник), заголовок, пояснение, дальше — факты и кнопки. Сканлиния 1.6 с — пока ждём (reduced motion — без неё и без мигания). */
export function SignStatus({ kind, title, body, children, testID }: { kind: SignKind; title: string; body?: string; children?: ReactNode; testID?: string }) {
  const live = kind !== 'unknown'
  return (
    <View accessibilityLiveRegion="polite" style={{ backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.lg, borderWidth: 1, gap: space[2], overflow: 'hidden', padding: space[4] }} testID={testID}>
      {live ? <ScanLine seconds={1.6} /> : null}
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2], height: 24 }}>
        {live ? <BlinkDot /> : <Glyph shape="triangle" tone="caution" />}
        <Text tone={live ? 'ink' : 'caution'} variant="label">{t(`sign.state_${kind}`)}</Text>
      </View>
      <Text variant="heading">{title}</Text>
      {body ? <Text tone="inkMuted" variant="bodySm">{body}</Text> : null}
      {children}
    </View>
  )
}
