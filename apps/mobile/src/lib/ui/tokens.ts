// Токены дизайн-системы v2 (docs/design/v2/tokens.json, ADR-0021). Цвета те же, что в global.css (@theme).
import type { TextStyle } from 'react-native';

export const color = {
  bg000: '#07090b',
  bg100: '#0d1013',
  bg200: '#151a1e',
  line: '#232a30',
  lineStrong: '#5f6b75',
  ink: '#f2f5f7',
  inkMuted: '#a3adb6',
  inkFaint: '#7d8892',
  inkInverse: '#07090b',
  clean: '#3fd9c4',
  caution: '#f2b33d',
  danger: '#ff5a47',
  cleanDim: '#0b2622',
  cautionDim: '#2b2008',
  dangerDim: '#33120e',
  // Нет в tokens.json, есть только в Components.dc.html (статус Guard «Executed»).
  info: '#6ea8ff',
  infoDim: '#10203a',
} as const;

export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32, 12: 48 } as const;
export const radius = { sm: 4, md: 8, lg: 20 } as const;

// На Android каждое начертание — своё семейство (имя файла без расширения), fontWeight с ними не смешивать.
export const font = {
  regular: 'Geist-Regular',
  medium: 'Geist-Medium',
  semibold: 'Geist-SemiBold',
  monoRegular: 'GeistMono-Regular',
  monoMedium: 'GeistMono-Medium',
} as const;

/** letterSpacing макета в em → px от размера шрифта. */
const em = (size: number, k: number) => Math.round(size * k * 100) / 100;

export type TextVariant = 'hero' | 'title' | 'heading' | 'body' | 'bodySm' | 'score' | 'data' | 'label';

export const typography: Record<TextVariant, TextStyle> = {
  hero: { fontFamily: font.semibold, fontSize: 64, lineHeight: 64, letterSpacing: em(64, -0.04) },
  title: { fontFamily: font.semibold, fontSize: 28, lineHeight: 32, letterSpacing: em(28, -0.02) },
  heading: { fontFamily: font.semibold, fontSize: 20, lineHeight: 26, letterSpacing: em(20, -0.01) },
  body: { fontFamily: font.regular, fontSize: 16, lineHeight: 24 },
  bodySm: { fontFamily: font.regular, fontSize: 14, lineHeight: 20 },
  score: { fontFamily: font.monoMedium, fontSize: 56, lineHeight: 56, letterSpacing: em(56, -0.02), fontVariant: ['tabular-nums'] },
  data: { fontFamily: font.monoMedium, fontSize: 14, lineHeight: 20, fontVariant: ['tabular-nums'] },
  label: { fontFamily: font.monoMedium, fontSize: 11, lineHeight: 16, letterSpacing: em(11, 0.08), textTransform: 'uppercase' },
};
