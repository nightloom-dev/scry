import type { Fact } from '@scry/shared';

import type { color } from './tokens';

/** Удержание «Hold to confirm»: 1.5 с (решение лида A-79). */
export const HOLD_MS = 1500;
/** Reduced motion: заливка HoldButton ступенями 1/3, 2/3, 1 (3 x 500 мс), без анимации. */
export const HOLD_STEPS = 3;

/** Бесконечный цикл идёт, пока экран в фокусе и нет reduced motion. */
export const loopRuns = (reduced: boolean, focused: boolean) => !reduced && focused;

/**
 * Удержание HoldButton: `set(p)` — заливка 0..1 (ступени только при reduced), `done` — по истечении HOLD_MS.
 * Возвращает отмену (всех таймеров).
 */
export function startHold(reduced: boolean, set: (p: number) => void, done: () => void) {
  const timers: ReturnType<typeof setTimeout>[] = [];
  if (reduced) {
    for (let i = 1; i < HOLD_STEPS; i++) timers.push(setTimeout(() => set(i / HOLD_STEPS), (HOLD_MS / HOLD_STEPS) * i));
  }
  timers.push(setTimeout(() => { set(1); done(); }, HOLD_MS));
  return () => timers.forEach(clearTimeout);
}

export const SLIDER_THUMB = 16;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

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
