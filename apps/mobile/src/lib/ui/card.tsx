import type { ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';

import { color, radius, space } from './tokens';

/** Card style: bg-100 background, 1 px line border, radius-md, 16 padding (for Pressable cards). */
export const cardStyle = { backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, padding: space[4] } as const;

/** Card ("You" block, RWA tokens). */
export function Card({ children, style, ...rest }: ViewProps & { children: ReactNode }) {
  return <View {...rest} style={[cardStyle, style]}>{children}</View>;
}
