import { type ReactNode, useEffect, useMemo } from 'react';
import { useIsFocused } from 'expo-router';
import { type StyleProp, View, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, Easing, FadeIn, LinearTransition, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { loopRuns } from './controls-logic';
import { color } from './tokens';
import { TRANSITION_BEZIER, TRANSITION_MS } from './transition-spec';

/** ScryOverlay has no navigator (useIsFocused throws), so treat it as focused; navigator presence never changes during the lifetime. */
function useFocused() {
  try {
    return useIsFocused();
  } catch {
    return true;
  }
}

/** Endless 0 -> 1 sweep of a given duration; stays at 0 under reduced motion and while the screen is unfocused. */
export function useLoop(durationMs: number, reduced: boolean) {
  const p = useSharedValue(0);
  const run = loopRuns(reduced, useFocused());
  useEffect(() => {
    if (!run) {
      cancelAnimation(p);
      p.set(0);
      return;
    }
    p.set(withRepeat(withTiming(1, { duration: durationMs, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(p);
  }, [durationMs, run, p]);
  return p;
}

/** 1 s blink: opacity 1 for 0-49%, 0.25 for 50-100%, stepped. No blinking under reduced motion. */
export function Blink({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const p = useLoop(1000, reduced);
  const style = useAnimatedStyle(() => ({ opacity: p.value < 0.5 ? 1 : 0.25 }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

/** 1px line sweeping top to bottom over the parent, linear, `seconds` per pass. No line under reduced motion. */
export function ScanLine({ seconds = 1.6, tone = 'ink', opacity = 0.6 }: { seconds?: number; tone?: keyof typeof color; opacity?: number }) {
  const reduced = useReducedMotion();
  const p = useLoop(seconds * 1000, reduced);
  const style = useAnimatedStyle(() => ({ top: `${p.value * 100}%` }));
  if (reduced) return null;
  return (
    <View pointerEvents="none" style={{ bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 }}>
      <Animated.View style={[{ backgroundColor: color[tone], height: 1, left: 0, opacity, position: 'absolute', right: 0 }, style]} />
    </View>
  );
}

/** Blinking 6x6 ink square: the live-status dot (header, onboarding steps, permissions). */
export function BlinkDot() {
  return (
    <Blink>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ backgroundColor: color.ink, height: 6, width: 6 }} />
    </Blink>
  );
}

const EASE = Easing.bezierFn(...TRANSITION_BEZIER);

/** Layout, and enter presets for content changes; all undefined with reduced motion, so the change is instant. */
export function useTransitions() {
  const reduced = useReducedMotion();
  return useMemo(
    () => (reduced
      ? { layout: undefined, enter: undefined }
      : {
          layout: LinearTransition.duration(TRANSITION_MS.layout).easing(EASE),
          enter: FadeIn.duration(TRANSITION_MS.enter).easing(EASE),
        }),
    [reduced],
  );
}

/**
 * A block whose position or size can change when content changes: it glides to its new frame.
 * `fade` also fades it in when it mounts (a keyed change re-fades). There is no exit animation: a removed node would linger with its ancestors.
 */
export function Smooth({ children, style, fade = false }: { children: ReactNode; style?: StyleProp<ViewStyle>; fade?: boolean }) {
  const tr = useTransitions();
  return (
    <Animated.View entering={fade ? tr.enter : undefined} layout={tr.layout} style={style}>
      {children}
    </Animated.View>
  );
}
