import { type ReactNode, useEffect, useMemo } from 'react';
import { useIsFocused } from 'expo-router';
import { type StyleProp, View, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, Easing, FadeIn, FadeOut, LinearTransition, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { loopRuns } from './controls-logic';
import { color } from './tokens';
import { TRANSITION_BEZIER, TRANSITION_MS } from './transition-spec';

/** В ScryOverlay навигатора нет (useIsFocused бросает) — считаем, что в фокусе; наличие навигатора за время жизни не меняется. */
function useFocused() {
  try {
    return useIsFocused();
  } catch {
    return true;
  }
}

/** Бесконечный проход 0 -> 1 заданной длительности; стоит на 0 при reduced motion и пока экран вне фокуса. */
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

/** k-blink макета: 1 с, 0–49% opacity 1, 50–100% 0.25, шаговая. Reduced motion — без мигания. */
export function Blink({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const p = useLoop(1000, reduced);
  const style = useAnimatedStyle(() => ({ opacity: p.value < 0.5 ? 1 : 0.25 }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

/** k-scan макета: линия 1px сверху вниз по родителю, linear, `seconds` на проход (1.6/1.8). Reduced motion — линии нет. */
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

/** Мигающий квадрат 6x6 ink — точка живого статуса (k-blink): шапка, шаги входа, права. */
export function BlinkDot() {
  return (
    <Blink>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ backgroundColor: color.ink, height: 6, width: 6 }} />
    </Blink>
  );
}

const EASE = Easing.bezierFn(...TRANSITION_BEZIER);

/** Layout, enter and exit presets for content changes; all undefined with reduced motion, so the change is instant. */
export function useTransitions() {
  const reduced = useReducedMotion();
  return useMemo(
    () => (reduced
      ? { layout: undefined, enter: undefined, exit: undefined }
      : {
          layout: LinearTransition.duration(TRANSITION_MS.layout).easing(EASE),
          enter: FadeIn.duration(TRANSITION_MS.enter).easing(EASE),
          exit: FadeOut.duration(TRANSITION_MS.exit),
        }),
    [reduced],
  );
}

/**
 * A block whose position or size can change when content changes: it glides to its new frame.
 * `fade` also fades it in when it mounts (a keyed change re-fades), `exit` fades it out when it is removed.
 * Use `exit` only on non-interactive blocks, the removed node lingers for TRANSITION_MS.exit.
 */
export function Smooth({ children, style, fade = false, exit = false }: { children: ReactNode; style?: StyleProp<ViewStyle>; fade?: boolean; exit?: boolean }) {
  const tr = useTransitions();
  return (
    <Animated.View entering={fade ? tr.enter : undefined} exiting={exit ? tr.exit : undefined} layout={tr.layout} style={style}>
      {children}
    </Animated.View>
  );
}
