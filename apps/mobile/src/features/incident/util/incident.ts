// Чистая логика экрана инцидента (§7.6): Explorer-ссылка по кластеру, точки графика, хронология.
import type { Cluster, IncidentDetail, Level } from '@scry/shared';

type Event = IncidentDetail['events'][number];

/** Explorer: devnet -> ?cluster=devnet, mainnet без параметра. */
export const explorerTxUrl = (sig: string, cluster: Cluster) =>
  `https://explorer.solana.com/tx/${sig}${cluster === 'devnet' ? '?cluster=devnet' : ''}`;

/** Уровень тревоги 1..3 -> визуальный Level (§11.5): 3 = DANGER, остальные CAUTION. */
export const incidentLevel = (n: number): Level => (n >= 3 ? 'DANGER' : 'CAUTION');

/** Хронология: старые сверху; стабильно для равных `at`. */
export const sortEvents = (events: Event[]): Event[] => [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

const byTime = (chart: [number, number][]) => [...chart].sort((a, b) => a[0] - b[0]);

/** Точки графика в 0..1 (x по времени, y по цене, y=0 вверху). Нулевой размах -> середина. */
export function chartPoints(chart: [number, number][]): { x: number; y: number }[] {
  const pts = byTime(chart);
  if (!pts.length) return [];
  const t0 = pts[0]![0], dt = pts[pts.length - 1]![0] - t0;
  const ys = pts.map((p) => p[1]);
  const lo = Math.min(...ys), dy = Math.max(...ys) - lo;
  return pts.map(([at, v]) => ({ x: dt ? (at - t0) / dt : 0.5, y: dy ? 1 - (v - lo) / dy : 0.5 }));
}

/** Изменение цены от первой до последней точки, % (1 знак); null без базы. */
export function chartChangePct(chart: [number, number][]): number | null {
  const pts = byTime(chart);
  const first = pts[0]?.[1], last = pts[pts.length - 1]?.[1];
  return first && last !== undefined ? Math.round(((last - first) / first) * 1000) / 10 : null;
}
