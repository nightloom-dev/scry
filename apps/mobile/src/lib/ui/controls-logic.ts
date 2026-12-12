import type { Fact } from '@scry/shared';

import type { color } from './tokens';

/** Удержание «Hold to confirm»: 1.5 с (решение лида A-79). */
export const HOLD_MS = 1500;
export const SLIDER_THUMB = 16;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Доля заливки HoldButton после `elapsedMs` удержания. */
export const holdProgress = (elapsedMs: number) => clamp(elapsedMs / HOLD_MS, 0, 1);

/** Целое значение слайдера по x касания: центр бегунка идёт от thumb/2 до width - thumb/2. */
export function sliderValue(x: number, width: number, min: number, max: number, thumb = SLIDER_THUMB) {
  const span = width - thumb;
  if (span <= 0) return min;
  return Math.round(min + clamp((x - thumb / 2) / span, 0, 1) * (max - min));
}

/** Левый край бегунка для значения. */
export const thumbLeft = (value: number, width: number, min: number, max: number, thumb = SLIDER_THUMB) =>
  ((clamp(value, min, max) - min) / (max - min)) * Math.max(0, width - thumb);

/** Цвет значения факта: critical — danger, warn — caution, остальное — обычный. */
export const factTone = (severity: Fact['severity']): keyof typeof color => (severity === 'critical' ? 'danger' : severity === 'warn' ? 'caution' : 'ink');
