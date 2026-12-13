// Точки графика цены (общие для инцидента и RWA).
/**
 * График из одного отсортированного по времени массива: точки в 0..1 (x по времени, y по цене,
 * y=0 вверху; нулевой размах -> середина), первая/последняя цена и изменение в % (1 знак; null без базы).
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

/** Точки polyline графика в `w`×`h` px: x по времени, y по цене, отступ `pad` сверху и снизу (макет: линия 1.5 px). */
export function chartLine(points: { x: number; y: number }[], w: number, h: number, pad = 6): string {
  return points.map((p) => `${+(p.x * w).toFixed(1)},${+(pad + p.y * (h - 2 * pad)).toFixed(1)}`).join(' ');
}

/** Ряд «Price · 1h»: нужны хотя бы две точки, иначе графика нет. */
export const price1hOf = (p: [number, number][] | undefined): [number, number][] | null => (p && p.length >= 2 ? p : null);
