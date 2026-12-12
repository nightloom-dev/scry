// Deep link Red Phone `scry://exit?incident=<id>&pct=<50|100>` (§4.10 п.5): разбор параметров и тело exit/prepare.
import type { Cluster } from '@scry/shared';
import { ApiClientError } from '../../../lib/api/client';
import { en } from '../../../lib/i18n/en';

export const EXIT_PCTS = [50, 100] as const;
export type ExitPct = (typeof EXIT_PCTS)[number];
type Param = string | string[] | undefined;
const ID_RE = /^[\w-]{1,128}$/;
const one = (p: Param) => (Array.isArray(p) ? p[0] : p);

/** Допустимы только incident (непустой) и pct = 50 | 100; иное — null, запросов нет. */
export function parseExitParams(incident: Param, pct: Param): { incidentId: string; pct: ExitPct } | null {
  const id = one(incident);
  const p = one(pct)?.trim();
  const n = p && /^\d+$/.test(p) ? Number(p) : NaN;
  if (!id || !ID_RE.test(id) || !EXIT_PCTS.includes(n as ExitPct)) return null;
  return { incidentId: id, pct: n as ExitPct };
}

export const exitIncidentBody = (incidentId: string, pct: ExitPct, cluster: Cluster, wallet: string) => ({
  target: { kind: 'incident' as const, incidentId },
  pct,
  cluster,
  wallet,
});

/** Ключ замка подписи Exit: сам выход по инциденту. */
// ponytail: Exit и Щиты пока друг друга не блокируют — трактовку refId контракт не задаёт; связь (`guard:<refId>`) появится, когда сервер задаст refId (вопрос artem, scry-wisp-5pb).
export const exitLockIds = (incidentId: string) => [`exit:${incidentId}`];

/** Ключ текста ошибки exit/prepare: `error.<код сервера>`, если он есть в словаре, иначе общий `exit.error`. */
export const exitErrorKey = (e: unknown) => (e instanceof ApiClientError && `error.${e.code}` in en ? `error.${e.code}` : 'exit.error');
