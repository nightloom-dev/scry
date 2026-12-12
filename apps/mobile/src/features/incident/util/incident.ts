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
