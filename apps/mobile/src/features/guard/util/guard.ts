// Pure logic of the Escape Hatch UI: threshold, statuses, request building.
import type { ArmRequest, Guard } from '@scry/shared';
import { activeLock, type SignLock } from '../../wallet/util/sign-lock';

export const FLOOR_MIN = 15;
export const FLOOR_MAX = 60;
/** Slider position in Auto (ADR-0008). */
export const DEFAULT_FLOOR = 30;

/** Threshold within the 15-60 bounds, integer. NaN -> default. */
export const clampFloor = (n: number) => (Number.isFinite(n) ? Math.min(FLOOR_MAX, Math.max(FLOOR_MIN, Math.round(n))) : DEFAULT_FLOOR);

export const SENSITIVITIES = ['quiet', 'normal', 'combat'] as const;

/** Live on-chain Guard: it can be cancelled (CALL_ONLY is watch only, nothing to revoke). */
export const canCancel = (g: Pick<Guard, 'status'>) => g.status === 'ARMED' || g.status === 'NEEDS_RESIGN';

/** Positions under protection: "Exit all protected" is enabled only if there are any. */
export const hasProtected = (gs: Pick<Guard, 'status'>[]) => gs.some(canCancel);

type Net = Guard['cluster'];

export const armBody = (mint: string, cluster: Net, wallet: string, params: ArmRequest) => ({ mint, cluster, wallet, params: { ...params, floorPct: params.floorPct === null ? null : clampFloor(params.floorPct) } });

/** "Exit all protected" = exit/prepare kind=all, 100%. */
export const exitAllBody = (cluster: Net, wallet: string) => ({ target: { kind: 'all' as const }, pct: 100, cluster, wallet });

/** Id of the signing lock (wallet/util/sign-lock) for a Guard: the `guard:` prefix keeps Guard lock keys apart from mint keys. */
export const guardLockId = (id: string) => `guard:${id}`;

/** A Guard with a live lock whose list status is still the one it had at signing (the tag): actions stay blocked until the status changes or LOCK_TTL_MS. */
export const lockedIds = (locks: Record<string, SignLock | undefined>, list: Pick<Guard, 'id' | 'status'>[], now: number) =>
  new Set(list.filter((g) => { const l = activeLock(locks[guardLockId(g.id)], now); return !!l && (!l.tag || l.tag === g.status); }).map((g) => g.id));

