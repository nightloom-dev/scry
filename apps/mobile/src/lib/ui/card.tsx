import type { ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';

import { color, radius, space } from './tokens';

/** Карточка макета: фон bg-100, рамка line 1 px, radius-md, поля 16 (блок «You», кандидаты тикера, токены RWA). */
export function Card({ children, style, ...rest }: ViewProps & { children: ReactNode }) {
  return <View {...rest} style={[{ backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, padding: space[4] }, style]}>{children}</View>;
}
