/** Content-change transitions (ADR-0021 curve). Short and calm: no bounce, no overshoot, no stagger. */
export const TRANSITION_MS = {
  /** A block moves or the sheet grows or shrinks. */
  layout: 200,
  /** A block appears. */
  enter: 180,
} as const;

/** cubic-bezier(0.2, 0.8, 0.2, 1), the sheet entrance curve of the design. */
export const TRANSITION_BEZIER = [0.2, 0.8, 0.2, 1] as const;
