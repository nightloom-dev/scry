import type { Fact } from '@scry/shared';

import type { color } from './tokens';

/** "Hold to confirm" duration: 1.5 s. */
export const HOLD_MS = 1500;
/** Reduced motion: HoldButton fills in steps of 1/3, 2/3, 1 (3 x 500 ms), no animation. */
export const HOLD_STEPS = 3;

/** The endless loop runs only while the screen is focused and reduced motion is off. */
export const loopRuns = (reduced: boolean, focused: boolean) => !reduced && focused;

/**
 * HoldButton hold: `set(p)` is the fill 0..1 (steps only under reduced motion), `done` fires after HOLD_MS.
 * Returns a cancel function (clears all timers).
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

/** Integer slider value from the touch x: the thumb center runs from thumb/2 to width - thumb/2. */
export function sliderValue(x: number, width: number, min: number, max: number, thumb = SLIDER_THUMB) {
  const span = width - thumb;
  if (span <= 0) return min;
  return Math.round(min + clamp((x - thumb / 2) / span, 0, 1) * (max - min));
}

/** Left edge of the thumb for a value. */
export const thumbLeft = (value: number, width: number, min: number, max: number, thumb = SLIDER_THUMB) =>
  ((clamp(value, min, max) - min) / (max - min)) * Math.max(0, width - thumb);

/** Fact value color: critical is danger, warn is caution, anything else is plain. */
export const factTone = (severity: Fact['severity']): keyof typeof color => (severity === 'critical' ? 'danger' : severity === 'warn' ? 'caution' : 'ink');
