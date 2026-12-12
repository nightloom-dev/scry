// Чистая логика Escape Hatch UI §4.9: порог, статусы, сборка запросов.
import type { QueryClient } from '@tanstack/react-query';
import type { ArmParams, Guard, GuardStatus } from '@scry/shared';
import { DEFAULT_ARM } from '../../trade/util/trade';

export const FLOOR_MIN = 15;
export const FLOOR_MAX = 60;
export const FLOOR_STEP = 5;
/** Порог по умолчанию. */
// ponytail: контракт требует число (A-45); после ADR-0008 floorPct станет nullable и сервер посчитает по волатильности.
export const DEFAULT_FLOOR = DEFAULT_ARM.floorPct;

/** Порог в границах §6.5 (15–60), целое. NaN -> по умолчанию. */
export const clampFloor = (n: number) => (Number.isFinite(n) ? Math.min(FLOOR_MAX, Math.max(FLOOR_MIN, Math.round(n))) : DEFAULT_FLOOR);
export const stepFloor = (v: number, dir: 1 | -1) => clampFloor(v + dir * FLOOR_STEP);

export const SENSITIVITIES = ['quiet', 'normal', 'combat'] as const;

type Tone = { light: string; dark: string };
/** §11.5: статус = цвет + текст + иконка. §4.9: зелёный Armed, жёлтый Needs re-sign, серый Call-only, синий Executed, Cancelled — нейтральный.
 *  `color` — цвет иконки по теме, `bg` — фон плашки (для проверки контраста >=3:1 в тесте); `bgClass` — те же цвета классами. */
export const STATUS_VIEW: Record<GuardStatus, { labelKey: string; icon: 'shield-checkmark' | 'refresh-circle' | 'notifications' | 'flash' | 'close-circle'; textClass: string; color: Tone; bg: Tone; bgClass: string }> = {
  ARMED: { labelKey: 'guard.status.ARMED', icon: 'shield-checkmark', textClass: 'text-green-700 dark:text-green-400', color: { light: '#15803d', dark: '#4ade80' }, bg: { light: '#dcfce7', dark: '#052e16' }, bgClass: 'bg-green-100 dark:bg-green-950' },
  NEEDS_RESIGN: { labelKey: 'guard.status.NEEDS_RESIGN', icon: 'refresh-circle', textClass: 'text-amber-700 dark:text-amber-400', color: { light: '#b45309', dark: '#fbbf24' }, bg: { light: '#fef3c7', dark: '#451a03' }, bgClass: 'bg-amber-100 dark:bg-amber-950' },
  CALL_ONLY: { labelKey: 'guard.status.CALL_ONLY', icon: 'notifications', textClass: 'text-neutral-700 dark:text-neutral-300', color: { light: '#525252', dark: '#d4d4d4' }, bg: { light: '#e5e5e5', dark: '#262626' }, bgClass: 'bg-neutral-200 dark:bg-neutral-800' },
  EXECUTED: { labelKey: 'guard.status.EXECUTED', icon: 'flash', textClass: 'text-blue-700 dark:text-blue-400', color: { light: '#1d4ed8', dark: '#60a5fa' }, bg: { light: '#dbeafe', dark: '#172554' }, bgClass: 'bg-blue-100 dark:bg-blue-950' },
  CANCELLED: { labelKey: 'guard.status.CANCELLED', icon: 'close-circle', textClass: 'text-neutral-600 dark:text-neutral-400', color: { light: '#525252', dark: '#a3a3a3' }, bg: { light: '#f5f5f5', dark: '#171717' }, bgClass: 'bg-neutral-100 dark:bg-neutral-900' },
};

/** Живой on-chain Guard: его можно отменить (CALL_ONLY — только watch, отзывать нечего). */
export const canCancel = (g: Pick<Guard, 'status'>) => g.status === 'ARMED' || g.status === 'NEEDS_RESIGN';

/** Позиции под защитой: «Выйти из всех защищённых» включена, только если они есть. */
export const hasProtected = (gs: Pick<Guard, 'status'>[]) => gs.some(canCancel);

type Net = Guard['cluster'];

export const armBody = (mint: string, cluster: Net, wallet: string, params: ArmParams) => ({ mint, cluster, wallet, params: { ...params, floorPct: clampFloor(params.floorPct) } });

/** §4.9: «Выйти из всех защищённых» = exit/prepare kind=all, 100%. */
export const exitAllBody = (cluster: Net, wallet: string) => ({ target: { kind: 'all' as const }, pct: 100, cluster, wallet });

/** После этого срока blockhash подписанных транзакций протух: повтор безопасен, блок снимаем. */
export const LOCK_TTL_MS = 90_000;

/** Guard, по которым подпись уже ушла, а список ещё показывает прежний статус: действия по ним заблокированы до смены статуса или LOCK_TTL_MS. */
// ponytail: срок проверяется при рендере (список перезапрашивается раз в 30 с), отдельного таймера нет.
export const lockedIds = (snapshot: Record<string, { status: GuardStatus; at: number }>, list: Pick<Guard, 'id' | 'status'>[], now: number) =>
  new Set(Object.entries(snapshot).filter(([id, s]) => now - s.at < LOCK_TTL_MS && list.some((g) => g.id === id && g.status === s.status)).map(([id]) => id));

/** После подписи и после успешного повтора txConfirm: список Guard и позиции устарели. */
export const refreshGuards = (qc: QueryClient) => {
  void qc.invalidateQueries({ queryKey: ['guards'] });
  void qc.invalidateQueries({ queryKey: ['positions'] });
};
