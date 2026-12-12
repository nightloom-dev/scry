import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Svg, { Rect } from 'react-native-svg';

import { SLIDER_THUMB, sliderValue, thumbLeft } from './controls-logic';
import { Text } from './text';
import { color, radius, space } from './tokens';

/** Сегменты: пресеты суммы ($10/$25/$50) и чувствительность (Quiet/Normal/Combat) — одна сущность. */
export function Segmented<T extends string | number>({ label, options, value, onChange, testID }: { label: string; options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; testID?: string }) {
  return (
    <View accessibilityLabel={label} accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: space[2] }} testID={testID}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            key={String(o.value)}
            onPress={() => onChange(o.value)}
            style={{ alignItems: 'center', backgroundColor: on ? color.bg200 : 'transparent', borderColor: on ? color.ink : color.lineStrong, borderRadius: radius.md, borderWidth: 1, flex: 1, height: 44, justifyContent: 'center' }}
            testID={testID ? `${testID}-${o.value}` : undefined}
          >
            <Text tone={on ? 'ink' : 'inkMuted'} variant="data">{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const TICK_STEP = 6;

/** Слайдер: дорожка 4 dp, бегунок 16 dp, шкала засечек 1 px через 6 dp, подписи min/max. Жест — gesture-handler. */
export function Slider({ label, min, max, value, onChange, format = (v) => `${v}%`, testID }: { label: string; min: number; max: number; value: number; onChange: (v: number) => void; format?: (v: number) => string; testID?: string }) {
  const [width, setWidth] = useState(0);
  const pan = usePanGesture({
    activeOffsetX: [-4, 4],
    failOffsetY: [-12, 12],
    runOnJS: true,
    onBegin: (e) => onChange(sliderValue(e.x, width, min, max)),
    onUpdate: (e) => onChange(sliderValue(e.x, width, min, max)),
  });
  const left = thumbLeft(value, width, min, max);
  const ticks = Math.floor(width / TICK_STEP) + 1;
  return (
    <View
      accessible
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      accessibilityLabel={label}
      accessibilityRole="adjustable"
      accessibilityValue={{ max, min, now: value, text: format(value) }}
      onAccessibilityAction={(e) => onChange(Math.min(max, Math.max(min, value + (e.nativeEvent.actionName === 'increment' ? 1 : -1))))}
      testID={testID}
    >
      <GestureDetector gesture={pan}>
        <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height: 44, justifyContent: 'center' }}>
          <View style={{ backgroundColor: color.lineStrong, borderRadius: 2, height: 4 }} />
          <View style={{ backgroundColor: color.ink, borderRadius: 2, height: 4, left: 0, position: 'absolute', width: left + SLIDER_THUMB / 2 }} />
          <View style={{ backgroundColor: color.ink, borderRadius: SLIDER_THUMB / 2, height: SLIDER_THUMB, left, position: 'absolute', width: SLIDER_THUMB }} />
        </View>
      </GestureDetector>
      <Svg accessibilityElementsHidden height={8} importantForAccessibility="no-hide-descendants" width="100%">
        {Array.from({ length: ticks }, (_, i) => (
          <Rect fill={color.lineStrong} height={8} key={i} width={1} x={i * TICK_STEP} />
        ))}
      </Svg>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: space[1] }}>
        <Text tone="inkFaint" variant="label">{format(min)}</Text>
        <Text tone="inkFaint" variant="label">{format(max)}</Text>
      </View>
    </View>
  );
}

/** Switch 48x28: включён — заливка ink и бегунок ink-inverse справа. */
export function Switch({ label, value, onChange, testID }: { label: string; value: boolean; onChange: (v: boolean) => void; testID?: string }) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      hitSlop={{ bottom: 10, top: 10 }}
      onPress={() => onChange(!value)}
      style={{ backgroundColor: value ? color.ink : 'transparent', borderColor: value ? color.ink : color.lineStrong, borderRadius: 14, borderWidth: 1, height: 28, width: 48 }}
      testID={testID}
    >
      <View style={{ backgroundColor: value ? color.inkInverse : color.inkFaint, borderRadius: 11, height: 22, left: value ? 22 : 2, position: 'absolute', top: 2, width: 22 }} />
    </Pressable>
  );
}

/** Чип фильтра: зона нажатия 44, видимая высота 32, radius-sm, label mono. */
export function Chip({ label, on, onPress, testID }: { label: string; on: boolean; onPress: () => void; testID?: string }) {
  return (
    <Pressable accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={{ height: 44, justifyContent: 'center' }} testID={testID}>
      <View style={{ alignItems: 'center', backgroundColor: on ? color.bg200 : 'transparent', borderColor: on ? color.ink : color.lineStrong, borderRadius: radius.sm, borderWidth: 1, flexDirection: 'row', height: 32, paddingHorizontal: space[3] }}>
        <Text numberOfLines={1} tone={on ? 'ink' : 'inkMuted'} variant="label">{label}</Text>
      </View>
    </Pressable>
  );
}

/**
 * Лента чипов-фильтров (Discover, History): горизонтальная прокрутка до краёв экрана;
 * `inset` — горизонтальный отступ родителя (24), на него лента выходит за поля.
 */
export function FilterChips<T extends string>({ options, value, onChange, label, inset = space[6], testID }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string; inset?: number; testID?: string }) {
  return (
    <ScrollView accessibilityLabel={label} contentContainerStyle={{ gap: space[2], paddingHorizontal: inset }} horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, marginHorizontal: -inset }} testID={testID}>
      {options.map((o) => (
        <Chip key={o.value} label={o.label} on={o.value === value} onPress={() => onChange(o.value)} testID={testID ? `${testID}-${o.value}` : undefined} />
      ))}
    </ScrollView>
  );
}
