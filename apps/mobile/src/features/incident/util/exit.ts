// Deep link Red Phone `scry://exit?incident=<id>&pct=<50|100>` (§4.10 п.5): разбор параметров и тело exit/prepare.
import type { Cluster } from '@scry/shared';

import { guardLockId } from '../../guard/util/guard';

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

/** Ключи замка подписи Exit: сам выход по инциденту и Guard из refId транзакций (общие с Щитами — повтор из любого места заблокирован). */
// ponytail: refId у exit-транзакций в контракте не задан (exitPrepare.json), без него замок только `exit:<incident>`, перекрёстной блокировки со Щитами нет; появится refId — заработает сама.
export const exitLockIds = (incidentId: string, bundle?: { transactions: { refId?: string }[] }) =>
  [...new Set([`exit:${incidentId}`, ...(bundle?.transactions ?? []).flatMap((x) => (x.refId ? [guardLockId(x.refId)] : []))])];
