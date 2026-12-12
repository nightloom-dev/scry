// Чистая логика экрана инцидента (§7.6): Explorer-ссылка по кластеру, точки графика, хронология.
import type { IncidentDetail, Level } from '@scry/shared';

export { explorerTxUrl } from '../../../lib/explorer';

type Event = IncidentDetail['events'][number];

/** Уровень тревоги 1..3 -> визуальный Level (§11.5): 3 = DANGER, остальные CAUTION. */
export const incidentLevel = (n: number): Level => (n >= 3 ? 'DANGER' : 'CAUTION');

/** Хронология: старые сверху; стабильно для равных `at`. */
export const sortEvents = (events: Event[]): Event[] => [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
