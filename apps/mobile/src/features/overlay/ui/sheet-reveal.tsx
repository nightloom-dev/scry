import { type ReactNode, useEffect, useState } from 'react'
import { View } from 'react-native'
import { scheduleOnRN } from 'react-native-worklets'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'

import { CoinGeckoAttribution } from '@/lib/attribution'
import { t } from '@/lib/i18n'
import { Icon } from '@/lib/ui/icons'
import { ScanLine } from '@/lib/ui/motion'
import { Text } from '@/lib/ui/text'
import { color, radius, space } from '@/lib/ui/tokens'
import { REVEAL_MS, revealOpacity } from '../util/sheet-state'
import { SheetHeader } from './sheet-frame'

/** The skeleton content is about 575-590 dp (with a 1-2 line footer at 320 dp), hence 600: the footer is not clipped. */
const BODY_H = 600
const HEADER_H = 69 // 68 + 1 px line
/** Whole skeleton height: header plus body (see BODY_H). */
const SKELETON_H = HEADER_H + BODY_H

const Bar = ({ w, h = 16 }: { w: number | `${number}%`; h?: number }) => <View style={{ backgroundColor: color.bg200, borderRadius: radius.sm, height: h, width: w }} />
const hr = { borderTopColor: color.line, borderTopWidth: 1 } as const

function FactSkeleton({ label, w }: { label: string; w: number }) {
  return (
    <View style={[hr, { alignItems: 'center', flexDirection: 'row', gap: space[3], height: 49 }]}>
      <Text tone="inkFaint" variant="label">{label}</Text>
      <View style={{ flex: 1 }} />
      <Bar w={w} />
      <View style={{ alignItems: 'center', height: 48, justifyContent: 'center', marginRight: -space[3], width: 48 }}><Icon name="info" size={16} tone="line" /></View>
    </View>
  )
}

/** Skeleton body: bg-200 blocks, tick ruler, fact rows with an "i", attribution at the bottom. 600 dp. */
function SkeletonBody() {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={{ minHeight: BODY_H, paddingBottom: space[6], paddingHorizontal: space[6], paddingTop: 20 }}>
      <View style={{ alignItems: 'center', flexDirection: 'row', height: 32, justifyContent: 'space-between' }}>
        <Bar h={24} w={88} />
        <Bar w={104} />
      </View>
      {/* Like the real ScoreBlock: two caption lines (scale and "Computed by SCRY") and a 20 dp bar, minHeight 56, so the height does not jump on reveal. */}
      <View style={{ flexDirection: 'row', gap: space[4], marginTop: space[3], minHeight: 56 }}>
        <Bar h={56} w={40} />
        <View style={{ flex: 1, justifyContent: 'space-between', minWidth: 0 }}>
          <View>
            <Text tone="inkFaint" variant="label">{t('score.safety_scale')}</Text>
            <Text tone="inkFaint" variant="label">{t('attribution.computed_by_scry')}</Text>
          </View>
          <View style={{ height: 20, justifyContent: 'flex-end' }}>
            <View style={{ flexDirection: 'row', height: 8, overflow: 'hidden' }}>
              {Array.from({ length: 57 }, (_, i) => <View key={i} style={{ backgroundColor: color.line, marginRight: 5, width: 1 }} />)}
            </View>
          </View>
        </View>
      </View>
      <View style={{ gap: space[2], height: 52, marginTop: space[4] }}>
        <Bar h={22} w="100%" />
        <Bar h={22} w="62%" />
      </View>
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, height: 64, marginTop: space[4] }}>
        <Text tone="inkFaint" variant="label">{t('overlay.sk.price')}</Text>
      </View>
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[3] }}>
        <FactSkeleton label={t('overlay.sk.liquidity')} w={132} />
        <FactSkeleton label={t('overlay.sk.insiders')} w={104} />
        <FactSkeleton label={t('overlay.sk.hold')} w={64} />
      </View>
      <View style={{ borderColor: color.line, borderRadius: radius.md, borderWidth: 1, height: 48, marginTop: space[4] }} />
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: 20, height: 44, marginTop: space[1] }}>
        <Bar h={12} w={28} />
        <Bar h={12} w={44} />
        <Bar h={12} w={60} />
      </View>
      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}

/** Skeleton header: the target label (if known), "Scanning" on the right. */
function SkeletonHeader({ label, scanning }: { label: string | null; scanning?: ReactNode }) {
  return <SheetHeader glyph={label?.startsWith('$') ? label.charAt(1) : '–'} status={scanning} title={label ?? t('overlay.src.scan')} />
}

const Scanning = () => <Text tone="inkFaint" variant="label">{t('overlay.status.scanning')}</Text>

/** Waiting skeleton: header plus blocks; the scan line loops while we wait for the response. */
export function SheetSkeleton({ label }: { label: string | null }) {
  return (
    <View accessibilityLabel={t('overlay.loading')} accessibilityLiveRegion="polite" style={{ minHeight: SKELETON_H }}>
      <SkeletonHeader label={label} scanning={<Scanning />} />
      <SkeletonBody />
      <ScanLine seconds={1.6} />
    </View>
  )
}

/**
 * Result reveal: the result sits under the skeleton. While `ready` is false the skeleton shows a looping scan line;
 * once the card data is ready, the line makes one linear pass (2.07 s) from top to bottom and uncovers the result on the way
 * by sliding the cover away. The 1 px reveal line fades out by p=1 (`revealOpacity.scanning`).
 * The "Scanning" label does not fade; the sliding cover clips it. Reduced motion shows the result at once.
 */
export function SheetReveal({ label, ready, children }: { label: string | null; ready: boolean; children: ReactNode }) {
  const reduced = useReducedMotion()
  const p = useSharedValue(0)
  const h = useSharedValue(SKELETON_H)
  // Keep minHeight until the pass ends, otherwise the height jumps while the result is uncovered.
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!ready) return
    if (reduced) {
      p.set(1)
      setDone(true)
    } else p.set(withTiming(1, { duration: REVEAL_MS, easing: Easing.linear }, (f) => { if (f) scheduleOnRN(setDone, true) }))
  }, [ready, reduced, p])

  const cover = useAnimatedStyle(() => ({ height: (1 - p.get()) * h.get(), top: p.get() * h.get() }))
  const inner = useAnimatedStyle(() => ({ height: h.get(), top: -p.get() * h.get() }))
  const line = useAnimatedStyle(() => ({ opacity: revealOpacity.scanning(p.get()), top: p.get() * h.get() }))
  const fill = { left: 0, position: 'absolute', right: 0 } as const

  return (
    <View accessibilityLabel={ready ? undefined : t('overlay.loading')} accessibilityLiveRegion="polite" onLayout={(e) => h.set(e.nativeEvent.layout.height)} style={{ minHeight: done ? 0 : SKELETON_H, overflow: 'hidden' }}>
      {children}
      <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={[fill, { backgroundColor: color.bg100, overflow: 'hidden' }, cover]}>
        <Animated.View style={[fill, inner]}>
          <SkeletonHeader label={label} scanning={<Scanning />} />
          <SkeletonBody />
          {ready ? null : <ScanLine seconds={1.6} />}
        </Animated.View>
      </Animated.View>
      {ready && !reduced ? <Animated.View pointerEvents="none" style={[fill, { backgroundColor: color.ink, height: 1 }, line]} /> : null}
    </View>
  )
}
