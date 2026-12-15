import type { ReactNode } from 'react';
import { type StyleProp, View, type ViewStyle } from 'react-native';

import { t } from '../i18n';

import { ScanLine } from './motion';
import { color, radius } from './tokens';

/** A placeholder block for content that has not arrived. Static on purpose: nothing animates, so reduced motion needs no special case. */
export function Bone({ w, h = 12, round = false }: { w: number | `${number}%`; h?: number; round?: boolean }) {
  return <View importantForAccessibility="no-hide-descendants" style={{ backgroundColor: color.bg200, borderRadius: round ? h / 2 : radius.sm, height: h, width: w }} />;
}

/** One loading region per placeholder block: announces a single label and hides the ghosts from TalkBack. */
export function SkeletonRegion({ children, label, style, testID }: { children: ReactNode; label?: string; style?: StyleProp<ViewStyle>; testID?: string }) {
  return (
    <View accessibilityLabel={label ?? t('ui.loading')} accessibilityLiveRegion="polite" accessible importantForAccessibility="yes" testID={testID}>
      <View importantForAccessibility="no-hide-descendants" style={style}>{children}<ScanLine opacity={0.2} seconds={1.8} /></View>
    </View>
  );
}
