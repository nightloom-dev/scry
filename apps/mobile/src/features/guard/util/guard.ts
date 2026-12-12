// Чистая логика Escape Hatch UI §4.9: порог, статусы, сборка запросов.
import type { ArmRequest, Guard } from '@scry/shared';
import { DEFAULT_ARM } from '../../trade/util/trade';
import { activeLock, type SignLock } from '../../wallet/util/sign-lock';

export const FLOOR_MIN = 15;
export const FLOOR_MAX = 60;
export const FLOOR_STEP = 5;
/** Точка отсчёта кнопок ±5, пока сервер не вернул итоговый порог (по умолчанию порог — Auto, ADR-0008). */
export const DEFAULT_FLOOR = 30;

/** Порог в границах §6.5 (15–60), целое. NaN -> по умолчанию. */
export const clampFloor = (n: number) => (Number.isFinite(n) ? Math.min(FLOOR_MAX, Math.max(FLOOR_MIN, Math.round(n))) : DEFAULT_FLOOR);
export const stepFloor = (v: number, dir: 1 | -1) => clampFloor(v + dir * FLOOR_STEP);
/** Шаг ±5: в Auto (null) первый шаг идёт от итога сервера, если он есть, иначе от 30; дальше — число. */
export const nextFloor = (cur: number | null, resolved: number | null | undefined, dir: 1 | -1) => stepFloor(cur ?? resolved ?? DEFAULT_FLOOR, dir);

export const SENSITIVITIES = ['quiet', 'normal', 'combat'] as const;

/** Начальные параметры взвода: Auto-порог, чувствительность — из настройки по умолчанию (Настройки). */
export const armDefaults = (sensitivity: ArmRequest['sensitivity']): ArmRequest => ({ ...DEFAULT_ARM, sensitivity });

/** Живой on-chain Guard: его можно отменить (CALL_ONLY — только watch, отзывать нечего). */
export const canCancel = (g: Pick<Guard, 'status'>) => g.status === 'ARMED' || g.status === 'NEEDS_RESIGN';

/** Позиции под защитой: «Выйти из всех защищённых» включена, только если они есть. */
export const hasProtected = (gs: Pick<Guard, 'status'>[]) => gs.some(canCancel);

type Net = Guard['cluster'];

export const armBody = (mint: string, cluster: Net, wallet: string, params: ArmRequest) => ({ mint, cluster, wallet, params: { ...params, floorPct: params.floorPct === null ? null : clampFloor(params.floorPct) } });

/** §4.9: «Выйти из всех защищённых» = exit/prepare kind=all, 100%. */
export const exitAllBody = (cluster: Net, wallet: string) => ({ target: { kind: 'all' as const }, pct: 100, cluster, wallet });

/** Id замка подписи (wallet/util/sign-lock) для Guard: пространство имён рядом с mint. */
export const guardLockId = (id: string) => `guard:${id}`;

/** Guard с живым замком, статус в списке которого ещё тот же, что при подписи (тег): действия заблокированы до смены статуса или LOCK_TTL_MS. */
export const lockedIds = (locks: Record<string, SignLock | undefined>, list: Pick<Guard, 'id' | 'status'>[], now: number) =>
  new Set(list.filter((g) => { const l = activeLock(locks[guardLockId(g.id)], now); return !!l && (!l.tag || l.tag === g.status); }).map((g) => g.id));

