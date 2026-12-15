import { useEffect, useRef } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { t } from '../i18n';

import { HOLD_MS, startHold } from './controls-logic';
import { Text } from './text';
import { color, font, radius, space } from './tokens';

type ButtonProps = {
  label: string;
  /** Defaults to label. */
  accessibilityLabel?: string;
  /** Read after the label; use it to say why the button is disabled. */
  accessibilityHint?: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'text';
  /** A risky or irreversible action (sell, "Buy anyway…"): the label is danger in any variant; primary/secondary also get a danger border (primary without fill). */
  danger?: boolean;
  /** small: 44 dp, body-sm; the default is 48 dp, body. */
  small?: boolean;
  disabled?: boolean;
  /** Selected state for a11y (for example, a cast vote). */
  selected?: boolean;
  /** A request is in flight: an indicator replaces the label and the button is disabled (a11y busy). */
  loading?: boolean;
  /** Fills its parent's height: paired buttons in a row stay equal when one label wraps. */
  fill?: boolean;
  testID?: string;
};

/** Press ripple (matches the Kotlin IncomingAlarmActivity: ink/inkInverse, alpha 0x33). */
const ripple = (c: string) => ({ color: `${c}33` });

/** Buttons: Primary (ink fill), Secondary (line-strong border), Disabled, Small, Text button. */
export function Button({ label, accessibilityLabel, accessibilityHint, onPress, variant = 'primary', danger = false, small = false, disabled = false, selected, loading = false, fill = false, testID }: ButtonProps) {
  const off = disabled || loading;
  const a11y = { accessibilityHint, accessibilityLiveRegion: loading ? ('polite' as const) : ('none' as const), accessibilityLabel: accessibilityLabel ?? label, accessibilityRole: 'button' as const, accessibilityState: { disabled: off, selected, busy: loading }, disabled: off, onPress, testID };
  if (variant === 'text') {
    return (
      <Pressable {...a11y} android_ripple={ripple(color.ink)} style={{ alignItems: 'center', alignSelf: 'flex-start', flexDirection: 'row', height: 48, justifyContent: 'center', minWidth: 48 }}>
        <Text tone={disabled ? 'inkFaint' : danger ? 'danger' : 'inkMuted'} variant="label">{label}</Text>
      </Pressable>
    );
  }
  const primary = variant === 'primary' && !disabled && !danger;
  const red = danger && !disabled;
  return (
    <Pressable
      {...a11y}
      hitSlop={small ? { bottom: 2, top: 2 } : undefined}
      android_ripple={ripple(primary ? color.inkInverse : color.ink)}
      style={{
        alignItems: 'center',
        backgroundColor: disabled ? color.bg200 : primary ? color.ink : 'transparent',
        borderColor: disabled ? color.line : red ? color.danger : primary ? color.ink : color.lineStrong,
        borderRadius: radius.md,
        borderWidth: 1,
        flex: fill ? 1 : undefined,
        flexDirection: 'row',
        justifyContent: 'center',
        minHeight: small ? 44 : 48,
        paddingHorizontal: small ? space[4] : space[3],
        paddingVertical: space[1],
      }}
    >
      {loading ? (
        <ActivityIndicator color={primary ? color.inkInverse : color.ink} />
      ) : (
        <Text numberOfLines={2} style={{ fontFamily: font.semibold, textAlign: 'center' }} tone={disabled ? 'inkFaint' : red ? 'danger' : primary ? 'inkInverse' : 'ink'} variant={small ? 'bodySm' : 'body'}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * "Hold to confirm": caution border, caution-dim fill left to right over 1.5 s (HOLD_MS); releasing earlier rolls it back.
 * Reduced motion: the fill steps by thirds over 500 ms with no animation; the 1.5 s hold stays.
 */
export function HoldButton({ label, onConfirm, onHoldStart, disabled = false, neutral = false, testID }: { neutral?: boolean; label?: string; onConfirm: () => void; /** The press began: time to prepare what `onConfirm` will use. */ onHoldStart?: () => void; disabled?: boolean; testID?: string }) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(0);
  const cancel = useRef<(() => void) | null>(null);
  const confirm = useRef(onConfirm);
  confirm.current = onConfirm;
  const off = useRef(disabled);
  off.current = disabled;
  const fill = useAnimatedStyle(() => ({ width: `${progress.value * 100}%` }));
  const text = label ?? t('ui.hold_confirm');

  const stop = () => {
    cancel.current?.();
    cancel.current = null;
  };
  useEffect(() => stop, []);

  const start = () => {
    stop();
    onHoldStart?.();
    progress.set(0);
    if (!reduced) progress.set(withTiming(1, { duration: HOLD_MS, easing: Easing.linear }));
    cancel.current = startHold(reduced, (p) => progress.set(p), () => {
      cancel.current = null;
      if (!off.current) confirm.current();
    });
  };
  const release = () => {
    if (!cancel.current) return;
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
      android_ripple={ripple(color.ink)}
      disabled={disabled}
      onAccessibilityAction={(e) => {
        if (!off.current && e.nativeEvent.actionName === 'longpress') confirm.current();
      }}
      onPressIn={start}
      onPressOut={release}
      style={{ alignItems: 'center', borderColor: neutral ? color.lineStrong : color.caution, borderRadius: radius.md, borderWidth: 1, height: 48, justifyContent: 'center', overflow: 'hidden', paddingHorizontal: space[3] }}
      testID={testID}
    >
      <Animated.View pointerEvents="none" style={[{ backgroundColor: neutral ? color.lineStrong : color.cautionDim, bottom: 0, left: 0, position: 'absolute', top: 0 }, fill]} />
      <View pointerEvents="none">
        <Text numberOfLines={1} style={{ fontFamily: font.semibold }}>{text}</Text>
      </View>
    </Pressable>
  );
}
