// Чистая логика экрана инцидента (§7.6): Explorer-ссылка по кластеру, точки графика, хронология.
import type { Cluster, IncidentDetail, Level } from '@scry/shared';
import { getExplorerUrl } from '@wallet-ui/react-native-kit';

type Event = IncidentDetail['events'][number];

/** Explorer: devnet -> ?cluster=devnet, mainnet без параметра (url кластера не используется). */
export const explorerTxUrl = (sig: string, cluster: Cluster) =>
  getExplorerUrl({ network: { id: `solana:${cluster}`, url: '' }, path: `/tx/${sig}`, provider: 'solana' });

/** Уровень тревоги 1..3 -> визуальный Level (§11.5): 3 = DANGER, остальные CAUTION. */
export const incidentLevel = (n: number): Level => (n >= 3 ? 'DANGER' : 'CAUTION');

/** Хронология: старые сверху; стабильно для равных `at`. */
export const sortEvents = (events: Event[]): Event[] => [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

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
