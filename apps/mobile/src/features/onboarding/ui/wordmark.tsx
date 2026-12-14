import { useEffect } from 'react'
import { View } from 'react-native'
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated'
import Svg, { Defs, Pattern, Rect, Text as SvgText } from 'react-native-svg'

import { useSplashHidden } from '@/lib/splash-state'
import { LOGO_ANIM } from '@/features/onboarding/util/onboarding'
import { color, font, space } from '@/lib/ui/tokens'

const H = 120
const SCAN_FADE_MS = 140 // Wordmark.dc.html: линия появляется и гаснет плавно
const TEXT = { fontFamily: font.semibold, fontSize: 132, letterSpacing: -5.28, x: -6, y: 114 } as const

function Word({ filled }: { filled: boolean }) {
  return (
    <Svg height={H} style={{ overflow: 'visible' }} width="100%">
      <SvgText fill={filled ? color.ink : 'none'} stroke={filled ? undefined : color.lineStrong} strokeWidth={filled ? undefined : 1} {...TEXT}>SCRY</SvgText>
    </Svg>
  )
}

/**
 * Логотип шага 1 (макет Wordmark): контур SCRY lineStrong + заливка ink, которая проявляется сверху вниз (c-reveal),
 * и линия скана 1 px по ней (c-scan). В макете цикл 7 с бесконечный; здесь один проход 8%…36% цикла, дальше заливка остаётся.
 * Проход стартует после скрытия сплэша. Reduced motion — сразу заливка, без линии.
 */
export function Wordmark({ compact = false }: { compact?: boolean }) {
  const reduced = useReducedMotion()
  const shown = useSplashHidden()
  const p = useSharedValue(reduced ? 1 : 0)
  const line = useSharedValue(0)
  useEffect(() => {
    if (reduced) {
      p.set(1)
      return
    }
    if (!shown) return
    p.set(withDelay(LOGO_ANIM.delayMs, withTiming(1, { duration: LOGO_ANIM.durationMs, easing: Easing.linear })))
    line.set(
      withDelay(
        LOGO_ANIM.delayMs,
        withSequence(
          withTiming(1, { duration: SCAN_FADE_MS }),
          withDelay(LOGO_ANIM.durationMs - SCAN_FADE_MS, withTiming(0, { duration: SCAN_FADE_MS })),
        ),
      ),
    )
    return () => {
      cancelAnimation(p)
      cancelAnimation(line)
    }
  }, [reduced, shown, p, line])
  const reveal = useAnimatedStyle(() => ({ height: p.value * H }))
  const scan = useAnimatedStyle(() => ({ opacity: line.value, top: p.value * H }))
  return (
    <View accessibilityLabel="SCRY" accessibilityRole="image" style={{ height: H, marginTop: compact ? space[2] : 20 }}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ left: 0, position: 'absolute', right: 0 }}>
        <Word filled={false} />
      </View>
      <Animated.View pointerEvents="none" style={[{ left: 0, overflow: 'hidden', position: 'absolute', right: 0, top: 0 }, reveal]}>
        <View style={{ height: H }}>
          <Word filled />
        </View>
      </Animated.View>
      <Animated.View pointerEvents="none" style={[{ backgroundColor: color.ink, height: 1, left: -24, position: 'absolute', right: -24 }, scan]} />
    </View>
  )
}

/** Линейка делений под логотипом: штрих 1 px каждые 6 px, высота 8. */
export function Ticks() {
  return (
    <Svg accessibilityElementsHidden height={8} importantForAccessibility="no-hide-descendants" style={{ marginTop: 16 }} width="100%">
      <Defs>
        <Pattern height={8} id="ticks" patternUnits="userSpaceOnUse" width={6}>
          <Rect fill={color.lineStrong} height={8} width={1} x={0} y={0} />
        </Pattern>
      </Defs>
      <Rect fill="url(#ticks)" height={8} width="100%" />
    </Svg>
  )
}
