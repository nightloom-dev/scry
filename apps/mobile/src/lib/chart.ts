// Price chart points (shared by incident and RWA).
/**
 * Chart from one time-sorted array: points in 0..1 (x by time, y by price,
 * y=0 at the top; zero range -> middle), first/last price and change in % (1 decimal; null without a base).
 */
export function chartView(chart: [number, number][]) {
  const sorted = [...chart].sort((a, b) => a[0] - b[0]);
  const first = sorted[0]?.[1] ?? null, last = sorted[sorted.length - 1]?.[1] ?? null;
  const t0 = sorted[0]?.[0] ?? 0, dt = sorted.length ? sorted[sorted.length - 1]![0] - t0 : 0;
  const ys = sorted.map((p) => p[1]);
  const lo = Math.min(...ys), dy = Math.max(...ys) - lo;
  const points = sorted.map(([at, v]) => ({ x: dt ? (at - t0) / dt : 0.5, y: dy ? 1 - (v - lo) / dy : 0.5 }));
  const changePct = first && last !== null ? Math.round(((last - first) / first) * 1000) / 10 : null;
  return { points, first, last, changePct };
}

/** Polyline points in `w`×`h` px: x by time, y by price, `pad` above and below. */
export function chartLine(points: { x: number; y: number }[], w: number, h: number, pad = 6): string {
  return points.map((p) => `${+(p.x * w).toFixed(1)},${+(pad + p.y * (h - 2 * pad)).toFixed(1)}`).join(' ');
}

/** The "Price · 1h" series: needs at least two points, otherwise there is no chart. */
export const price1hOf = (p: [number, number][] | undefined): [number, number][] | null => (p && p.length >= 2 ? p : null);
