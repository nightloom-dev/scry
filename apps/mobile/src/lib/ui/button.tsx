import { useEffect, useRef } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { t } from '../i18n';

import { HOLD_MS } from './controls-logic';
import { Text } from './text';
import { color, font, radius, space } from './tokens';

type ButtonProps = {
  label: string;
  /** По умолчанию — label. */
  accessibilityLabel?: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'text';
  /** small: 44 dp, body-sm (Components: «Small»); по умолчанию 48 dp, body. */
  small?: boolean;
  disabled?: boolean;
  /** Выбранное состояние для a11y (например, поданный голос). */
  selected?: boolean;
  testID?: string;
};

/** Кнопки макета: Primary (заливка ink), Secondary (рамка line-strong), Disabled, Small, Text button. */
export function Button({ label, accessibilityLabel, onPress, variant = 'primary', small = false, disabled = false, selected, testID }: ButtonProps) {
  const a11y = { accessibilityLabel: accessibilityLabel ?? label, accessibilityRole: 'button' as const, accessibilityState: { disabled, selected }, disabled, onPress, testID };
  if (variant === 'text') {
    return (
      <Pressable {...a11y} style={{ alignItems: 'center', alignSelf: 'flex-start', flexDirection: 'row', height: 44 }}>
        <Text tone={disabled ? 'inkFaint' : 'inkMuted'} variant="label">{label}</Text>
      </Pressable>
    );
  }
  const primary = variant === 'primary' && !disabled;
  return (
    <Pressable
      {...a11y}
      style={{
        alignItems: 'center',
        backgroundColor: disabled ? color.bg200 : primary ? color.ink : 'transparent',
        borderColor: disabled ? color.line : primary ? color.ink : color.lineStrong,
        borderRadius: radius.md,
        borderWidth: 1,
        flexDirection: 'row',
        height: small ? 44 : 48,
        justifyContent: 'center',
        paddingHorizontal: small ? space[4] : space[3],
      }}
    >
      <Text adjustsFontSizeToFit minimumFontScale={0.8} numberOfLines={1} style={{ fontFamily: font.semibold }} tone={disabled ? 'inkFaint' : primary ? 'inkInverse' : 'ink'} variant={small ? 'bodySm' : 'body'}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * «Hold to confirm»: рамка caution, заливка caution-dim слева направо за 1.5 с (HOLD_MS), отпустил раньше — откат.
 * Reduced motion: заливка без анимации (заполняется по завершении), удержание 1.5 с сохраняется.
 */
export function HoldButton({ label, onConfirm, disabled = false, testID }: { label?: string; onConfirm: () => void; disabled?: boolean; testID?: string }) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confirm = useRef(onConfirm);
  confirm.current = onConfirm;
  const off = useRef(disabled);
  off.current = disabled;
  const fill = useAnimatedStyle(() => ({ width: `${progress.value * 100}%` }));
  const text = label ?? t('ui.hold_confirm');

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);

  const start = () => {
    stop();
    progress.set(0);
    if (!reduced) progress.set(withTiming(1, { duration: HOLD_MS, easing: Easing.linear }));
    timer.current = setTimeout(() => {
      timer.current = null;
      progress.set(1);
      if (!off.current) confirm.current();
    }, HOLD_MS);
  };
  const release = () => {
    if (!timer.current) return;
    stop();
    cancelAnimation(progress);
    progress.set(reduced ? 0 : withTiming(0, { duration: 200, easing: Easing.out(Easing.quad) }));
  };

  return (
    <Pressable
      accessibilityActions={[{ name: 'longpress', label: text }]}
      accessibilityHint={t('ui.hold_hint')}
      accessibilityLabel={text}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onAccessibilityAction={(e) => {
        if (!off.current && e.nativeEvent.actionName === 'longpress') confirm.current();
      }}
      onPressIn={start}
      onPressOut={release}
      style={{ alignItems: 'center', borderColor: color.caution, borderRadius: radius.md, borderWidth: 1, height: 48, justifyContent: 'center', overflow: 'hidden', paddingHorizontal: space[3] }}
      testID={testID}
    >
      <Animated.View pointerEvents="none" style={[{ backgroundColor: color.cautionDim, bottom: 0, left: 0, position: 'absolute', top: 0 }, fill]} />
      <View pointerEvents="none">
        <Text numberOfLines={1} style={{ fontFamily: font.semibold }}>{text}</Text>
      </View>
    </Pressable>
  );
}
