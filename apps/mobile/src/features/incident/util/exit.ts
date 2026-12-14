// Red Phone deep link `scry://exit?incident=<id>&pct=<50|100>`: parameter parsing and the exit/prepare body.
import type { Cluster } from '@scry/shared';
import { apiErrorKey } from '../../../lib/format';

export const EXIT_PCTS = [50, 100] as const;
export type ExitPct = (typeof EXIT_PCTS)[number];
type Param = string | string[] | undefined;
const ID_RE = /^[\w-]{1,128}$/;
const one = (p: Param) => (Array.isArray(p) ? p[0] : p);

/** Only incident (non-empty) and pct = 50 | 100 are valid; anything else is null and sends no request. */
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

/** Signing lock key for Exit: the exit itself for an incident. */
// Limitation: Exit and Shields do not block each other yet, since the contract does not define refId semantics; the link (`guard:<refId>`) comes once the server defines refId.
export const exitLockIds = (incidentId: string) => [`exit:${incidentId}`];

/** Error text key for exit/prepare: `error.<server code>` if it exists in the dictionary, otherwise the generic `exit.error`. */
export const exitErrorKey = (e: unknown) => apiErrorKey(e) ?? 'exit.error';
