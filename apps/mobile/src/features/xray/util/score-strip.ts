// Score tick strip: a 1 px tick every 6 px and a 2 px marker at the score/100 position.
export const TICK_STEP = 6
export const MARKER_W = 2

/** How many ticks fit in the width (each is a 1 px line followed by 5 px of space). */
export const tickCount = (width: number) => (width > 0 ? Math.ceil(width / TICK_STEP) : 0)

/** Left edge of the marker: centered at score% of the width; a score outside 0..100 is clamped to the edge. */
export const markerLeft = (score: number, width: number) => (Math.min(100, Math.max(0, score)) / 100) * width - MARKER_W / 2
