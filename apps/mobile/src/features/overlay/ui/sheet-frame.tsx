import { type ReactNode, useEffect, useMemo, useRef } from 'react'
import { PanResponder, Pressable, ScrollView, View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'

import { t } from '@/lib/i18n'
import { useTransitions } from '@/lib/ui/motion'
import { Text } from '@/lib/ui/text'
import { color, font, radius, space } from '@/lib/ui/tokens'

const SWIPE_CLOSE_DY = 80
/** Scrim fade-in, 0.36 s. The sheet slide-in is done by the native OverlayActivity skeleton, so the sheet here is in place from the first frame. */
const ENTER_MS = 360
const SCRIM = `${color.bg000}a3` // rgba(7,9,11,0.64)

/**
 * Sheet frame: scrim (fade) + sheet. No delay before the first frame; with reduced motion the scrim is instant. A swipe down from the top of the scroll closes the sheet.
 */
export function SheetFrame({ onClose, header, children }: { onClose: () => void; header?: ReactNode; children: ReactNode }) {
  const reduced = useReducedMotion()
  const tr = useTransitions()
  const scrim = useSharedValue(reduced ? 1 : 0)
  useEffect(() => {
    if (reduced) return
    scrim.set(withTiming(1, { duration: ENTER_MS, easing: Easing.linear }))
  }, [reduced, scrim])
  const scrimStyle = useAnimatedStyle(() => ({ opacity: scrim.get() }))

  const scrollY = useRef(0)
  const swipe = useMemo(
    () => PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => scrollY.current <= 0 && g.dy > 10 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderRelease: (_, g) => { if (g.dy > SWIPE_CLOSE_DY) onClose() },
    }),
    [onClose],
  )

  return (
    <View style={{ flex: 1, justifyContent: 'flex-end' }}>
      {/* Scrim closes by tap; hidden from TalkBack, which gets the handle's Close and the back gesture (ADR-0009). */}
      <Pressable accessible={false} importantForAccessibility="no" onPress={onClose} style={{ bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 }}>
        <Animated.View style={[{ flex: 1, backgroundColor: SCRIM }, scrimStyle]} />
      </Pressable>
      {/* The sheet is bottom-anchored, so a layout change moves its top edge: it grows upward and shrinks downward. Layout transitions do not run on first mount. */}
      <Animated.View
        {...swipe.panHandlers}
        layout={tr.layout}
        style={{ backgroundColor: color.bg100, borderColor: color.line, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, borderTopWidth: 1, maxHeight: '85%', overflow: 'hidden' }}
      >
        {/* The handle is the sheet's own Close for TalkBack (the scrim is hidden from it): a 48 dp node whose negative margin keeps the old 16 dp footprint. */}
        <Pressable accessibilityLabel={t('overlay.close')} accessibilityRole="button" onPress={onClose} style={{ alignItems: 'center', height: 48, marginBottom: -32, paddingTop: space[2] }}>
          <View style={{ backgroundColor: color.lineStrong, borderRadius: 2, height: 4, width: 36 }} />
        </Pressable>
        {header}
        <ScrollView keyboardShouldPersistTaps="handled" onScroll={(e) => { scrollY.current = e.nativeEvent.contentOffset.y }} scrollEventThrottle={16}>
          {children}
        </ScrollView>
      </Animated.View>
    </View>
  )
}

/** Sheet header: glyph, title, mono caption, status label on the right. Its height (68 dp + a 1 px line below) is mirrored by HEADER_H in sheet-reveal.tsx; change both together. */
export function SheetHeader({ glyph, title, sub, status }: { glyph: string; title: string; sub?: string; status?: ReactNode }) {
  return (
    <>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3], height: 68, paddingBottom: space[4], paddingHorizontal: space[6], paddingTop: space[3] }}>
        <View style={{ alignItems: 'center', backgroundColor: color.bg200, borderColor: color.line, borderRadius: 20, borderWidth: 1, height: 40, justifyContent: 'center', width: 40 }}>
          <Text tone="inkMuted" variant="data">{glyph}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ fontFamily: font.semibold }}>{title}</Text>
          {sub ? <Text numberOfLines={1} tone="inkMuted" variant="data">{sub}</Text> : null}
        </View>
        {status}
      </View>
      <View style={{ backgroundColor: color.line, height: 1 }} />
    </>
  )
}

/** Status label on the right of the header (SCANNING, READING, OFFLINE...). */
export const SheetStatus = ({ children }: { children: string }) => (
  <Text numberOfLines={1} tone="inkFaint" variant="label">{children}</Text>
)
