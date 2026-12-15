import type { ReactNode } from 'react'
import { View } from 'react-native'

import { t } from '@/lib/i18n'
import { Glyph } from '@/lib/ui/badge'
import { BlinkDot, ScanLine } from '@/lib/ui/motion'
import { Text } from '@/lib/ui/text'
import { color, radius, space } from '@/lib/ui/tokens'

/** Signing states: waiting for the wallet, sent, status unknown. `SignErrorText` renders the error. */
export type SignKind = 'waiting' | 'sent' | 'unknown'

/** State card: label (Blink or caution triangle), title, explanation, then facts and buttons. A 1.6 s scanline plays while waiting (reduced motion: no scanline, no blinking). */
export function SignStatus({ kind, title, body, children }: { kind: SignKind; title: string; body?: string; children?: ReactNode }) {
  const live = kind !== 'unknown'
  return (
    <View accessibilityLiveRegion="polite" style={{ backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.lg, borderWidth: 1, gap: space[2], overflow: 'hidden', padding: space[4] }}>
      {live ? <ScanLine /> : null}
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
