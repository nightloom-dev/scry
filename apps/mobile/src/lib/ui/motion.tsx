import { type ReactNode, useEffect } from 'react';
import { View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { color } from './tokens';

/** Бесконечный проход 0 -> 1 заданной длительности; при reduced motion стоит на 0. */
function useLoop(durationMs: number, reduced: boolean) {
  const p = useSharedValue(0);
  useEffect(() => {
    if (reduced) {
      cancelAnimation(p);
      p.set(0);
      return;
    }
    p.set(withRepeat(withTiming(1, { duration: durationMs, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(p);
  }, [durationMs, reduced, p]);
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
