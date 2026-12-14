import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Pressable, View } from 'react-native';

import { t } from '../i18n';

import { Icon, type IconName } from './icons';
import { Text } from './text';
import { color, space } from './tokens';

const ICON: Record<string, IconName> = { discover: 'discover', history: 'history', scan: 'scan', settings: 'settings', shields: 'shields' };

/** Таб-бар макета: 72 dp (+ нижний inset), верхняя линия, иконка 20 + подпись label; активная — ink, прочие — ink-faint. */
export function TabBar({ state, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const { bottom } = insets;
  return (
    <View accessibilityRole="tablist" style={{ backgroundColor: color.bg000, borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', height: 72 + bottom, paddingBottom: space[2] + bottom }}>
      {state.routes.map((route, i) => {
        const focused = state.index === i;
        const tone = focused ? 'ink' : 'inkFaint';
        const onPress = () => {
          const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) navigateToTab(route.key);
        };
        return (
          <Pressable
            accessibilityLabel={t(`screen.${route.name}.title`)}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            key={route.key}
            onPress={onPress}
            style={{ alignItems: 'center', flex: 1, gap: space[1], justifyContent: 'center' }}
            testID={`tab-${route.name}`}
          >
            <Icon name={ICON[route.name] ?? 'shields'} tone={tone} />
            <Text adjustsFontSizeToFit minimumFontScale={0.8} numberOfLines={1} style={{ paddingHorizontal: 2 }} tone={tone} variant="label">{t(`screen.${route.name}.title`)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
