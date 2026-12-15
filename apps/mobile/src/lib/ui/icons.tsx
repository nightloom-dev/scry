import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { color } from './tokens';

export type IconName = 'shields' | 'discover' | 'history' | 'settings' | 'info' | 'back' | 'scan' | 'search' | 'check' | 'close' | 'chevron' | 'phone' | 'pin' | 'share' | 'receipt';

/** New icons are drawn on the 20x20 viewBox with a 1.5 stroke and round caps and joins; color comes from a token. */
export function Icon({ name, size = 20, tone = 'ink' }: { name: IconName; size?: number; tone?: keyof typeof color }) {
  const c = color[tone];
  return (
    <Svg accessibilityElementsHidden fill="none" height={size} importantForAccessibility="no-hide-descendants" stroke={c} strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} viewBox="0 0 20 20" width={size}>
      {name === 'shields' ? <Path d="M10 2.5l6 2.2v4.6c0 3.6-2.5 6.6-6 8.2-3.5-1.6-6-4.6-6-8.2V4.7z" /> : null}
      {name === 'discover' ? (
        <>
          <Circle cx={10} cy={10} r={7} />
          <Circle cx={10} cy={10} fill={c} r={1.25} />
          <Path d="M10 3v2.5M10 14.5V17M3 10h2.5M14.5 10H17" />
        </>
      ) : null}
      {name === 'history' ? (
        <>
          <Circle cx={10} cy={10} r={7.25} />
          <Path d="M10 5.5V10l3 2" />
        </>
      ) : null}
      {name === 'settings' ? (
        <>
          <Path d="M3 6h8M15.5 6H17M3 14h1.5M9 14h8" />
          <Circle cx={13.25} cy={6} r={2} />
          <Circle cx={6.75} cy={14} r={2} />
        </>
      ) : null}
      {name === 'info' ? (
        <>
          <Circle cx={10} cy={10} r={7.25} />
          <Path d="M10 9.25v4.5" />
          <Circle cx={10} cy={6.4} fill={c} r={0.6} />
        </>
      ) : null}
      {name === 'back' ? <Path d="M12 4l-6 6 6 6" /> : null}
      {name === 'search' ? (
        <>
          <Circle cx={9} cy={9} r={5.5} />
          <Path d="M13.5 13.5L17 17" />
        </>
      ) : null}
      {name === 'check' ? <Path d="M4 10.5l4 4 8-9" /> : null}
      {name === 'close' ? <Path d="M5 5l10 10M15 5L5 15" /> : null}
      {name === 'chevron' ? <Path d="M8 4l6 6-6 6" /> : null}
      {name === 'pin' ? <Path d="M7 3h6l-1 5 3 3H5l3-3zM10 11v6" /> : null}
      {name === 'share' ? <Path d="M10 13V3M6 6.5L10 3l4 3.5M4 11v6h12v-6" /> : null}
      {name === 'receipt' ? (
        <>
          <Rect height={9} rx={1.5} width={9} x={7} y={7} />
          <Path d="M4 13V5.5A1.5 1.5 0 0 1 5.5 4H13" />
        </>
      ) : null}
      {name === 'scan' ? <Path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4M1.5 10h17" /> : null}
      {name === 'phone' ? <Path d="M5 3h3l1.5 4-2 1.2a8 8 0 0 0 4.3 4.3l1.2-2 4 1.5v3a1.5 1.5 0 0 1-1.6 1.5A13 13 0 0 1 3.5 4.6 1.5 1.5 0 0 1 5 3z" /> : null}
    </Svg>
  );
}
