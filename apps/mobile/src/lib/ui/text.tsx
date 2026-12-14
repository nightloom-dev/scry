import { Text as RNText, type TextProps as RNTextProps } from 'react-native';

import { color, type TextVariant, typography } from './tokens';

export type TextProps = RNTextProps & { variant?: TextVariant; tone?: keyof typeof color };

/** Text styles (ADR-0021): hero/title/heading/body/bodySm use Geist; score/data/label use Geist Mono. */
export function Text({ variant = 'body', tone = 'ink', style, ...rest }: TextProps) {
  return <RNText {...rest} style={[typography[variant], { color: color[tone] }, style]} />;
}
