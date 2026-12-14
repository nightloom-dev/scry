import { View } from 'react-native'
import Animated, { useAnimatedStyle, useReducedMotion } from 'react-native-reanimated'

import { GESTURE_FIRST, GESTURE_MS, GESTURE_STATIC, gestureFrame } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'
import { Glyph } from '@/lib/ui/badge'
import { useLoop } from '@/lib/ui/motion'
import { Text } from '@/lib/ui/text'
import { color, radius, space } from '@/lib/ui/tokens'

const SHEET_H = 56

/**
 * Step 1 loop: "text selection -> Scan with SCRY menu -> DANGER sheet", ~4 s, simple shapes, no video.
 * Reduced motion and an unfocused screen: the cycle stands still, reduced shows a static final frame.
 */
export function GestureLoop({ active = true }: { active?: boolean }) {
  const reduced = useReducedMotion()
  const p = useLoop(GESTURE_MS, reduced || !active) // before active it sits on the first frame: the line without selection
  const frame = () => {
    'worklet'
    return gestureFrame(reduced ? GESTURE_STATIC : active ? (p.get() + GESTURE_FIRST) % 1 : GESTURE_FIRST) // the cycle runs from the first frame, no opacity flash
  }
  const root = useAnimatedStyle(() => ({ opacity: frame().fade }))
  const selection = useAnimatedStyle(() => ({ width: `${frame().select * 100}%` }))
  const menu = useAnimatedStyle(() => ({ opacity: frame().menu, transform: [{ translateY: (1 - frame().menu) * 6 }] }))
  const tap = useAnimatedStyle(() => ({ opacity: frame().tap }))
  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - frame().sheet) * SHEET_H }] }))
  return (
    <View accessibilityLabel={t('onboarding.gesture.a11y')} accessibilityRole="image" style={{ backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, height: 136, overflow: 'hidden' }} testID="onboarding-gesture">
      <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[{ flex: 1 }, root]}>
        <View style={{ alignSelf: 'flex-start', marginLeft: space[4], marginRight: space[4], marginTop: space[4] }}>
          <Animated.View style={[{ backgroundColor: color.lineStrong, bottom: 0, left: 0, position: 'absolute', top: 0 }, selection]} />
          <Text numberOfLines={1} variant="bodySm">{t('onboarding.gesture.text')}</Text>
        </View>
        <Animated.View style={[{ backgroundColor: color.bg200, borderColor: color.lineStrong, borderRadius: radius.sm, borderWidth: 1, flexDirection: 'row', left: space[4], marginTop: space[2], position: 'absolute', top: 44 }, menu]}>
          <Text style={{ padding: space[2] }} tone="inkMuted" variant="bodySm">{t('onboarding.gesture.copy')}</Text>
          <View>
            <Animated.View style={[{ backgroundColor: color.lineStrong, bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 }, tap]} />
            <Text style={{ padding: space[2] }} variant="bodySm">{t('onboarding.gesture.scan')}</Text>
          </View>
        </Animated.View>
        <Animated.View style={[{ alignItems: 'center', backgroundColor: color.dangerDim, borderTopColor: color.danger, borderTopWidth: 1, bottom: 0, flexDirection: 'row', gap: space[2], height: SHEET_H, left: 0, paddingHorizontal: space[4], position: 'absolute', right: 0 }, sheet]}>
          <Glyph shape="cross" tone="danger" />
          <Text tone="danger" variant="label">{t('onboarding.gesture.danger')}</Text>
          <Text style={{ flex: 1 }} tone="inkMuted" variant="bodySm">{t('onboarding.gesture.reason')}</Text>
        </Animated.View>
      </Animated.View>
    </View>
  )
}
