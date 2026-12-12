import { Pressable, ScrollView, View } from 'react-native';

import { Text } from './text';
import { color, radius, space } from './tokens';

/**
 * Фильтры-чипы макета (Discover, History): высота касания 44, видимый чип 32, рамка 1 px, радиус 4, подпись label.
 * Лента прокручивается по горизонтали до краёв экрана: родитель с горизонтальным отступом 24 (`inset`).
 */
export function FilterChips<T extends string>({ options, value, onChange, label, inset = space[6], testID }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string; inset?: number; testID?: string }) {
  return (
    <ScrollView
      accessibilityLabel={label}
      contentContainerStyle={{ gap: space[2], paddingHorizontal: inset }}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, marginHorizontal: -inset }}
      testID={testID}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} key={o.value} onPress={() => onChange(o.value)} style={{ height: 44, justifyContent: 'center' }} testID={testID ? `${testID}-${o.value}` : undefined}>
            <View style={{ alignItems: 'center', backgroundColor: on ? color.bg200 : 'transparent', borderColor: on ? color.ink : color.lineStrong, borderRadius: radius.sm, borderWidth: 1, height: 32, justifyContent: 'center', paddingHorizontal: space[3] }}>
              <Text tone={on ? 'ink' : 'inkMuted'} variant="label">{o.label}</Text>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
