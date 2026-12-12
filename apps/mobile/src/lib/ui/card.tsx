import type { ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';

import { color, radius, space } from './tokens';

/** Стиль карточки макета: фон bg-100, рамка line 1 px, radius-md, поля 16 (для Pressable-карточек). */
export const cardStyle = { backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, padding: space[4] } as const;

/** Карточка макета (блок «You», токены RWA). */
export function Card({ children, style, ...rest }: ViewProps & { children: ReactNode }) {
  return <View {...rest} style={[cardStyle, style]}>{children}</View>;
}
