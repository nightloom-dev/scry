import { extractEntities } from '@scry/shared';
import type { PermissionKind, PermissionStatus } from '../../../../modules/scry-native';

export const STEPS = ['1', '2', '3'] as const;
export type Step = (typeof STEPS)[number];

export const parseStep = (s: string | undefined): Step => STEPS.find((x) => x === s) ?? '1';

/** Следующий маршрут после шага (или пропуска); после последнего — главная. */
export const nextHref = (s: Step): string => {
  const i = STEPS.indexOf(s);
  return i < STEPS.length - 1 ? `/onboarding/${STEPS[i + 1]}` : '/scan';
};

/** Первый запуск → онбординг, иначе вкладка Scan (дом приложения). */
export const initialHref = (done: boolean): string => (done ? '/scan' : '/onboarding/1');

/** Голое слово (2–15 символов) читаем как тикер: `quill` → `$quill`; остальное как есть. */
export const normalizeEntityText = (text: string): string => (/^[A-Za-z][A-Za-z0-9]{1,14}$/.test(text) ? '$' + text : text);

/** Поле шага 1: адрес → X-Ray токена, тикер (с «$» или без) → X-Ray тикера; иначе null. */
export function entityHref(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const bare = normalizeEntityText(text);
  for (const e of extractEntities(bare)) {
    if (e.kind === 'address') return `/xray/token/${e.ocrVariants?.[0] ?? e.value}`;
    if (e.kind === 'ticker') return `/xray/ticker/${e.symbol}`;
  }
  return null;
}

/** Порядок карточек шага 3 (§4.12). Плитка QS вне списка: состояние — `tileState`, запрос — системный диалог на API 33+. */
export const PERMISSION_ORDER: readonly PermissionKind[] = [
  'notifications',
  'fullScreenIntent',
  'dnd',
  'batteryOptimization',
  'assistant',
  'overlay',
];

/** Первый API, где плитку можно предложить системным диалогом (requestAddTileService); ниже — только вручную. */
const TILE_REQUEST_API = 33;
export type TileState = 'granted' | 'allow' | 'manual';

/** Плитка QS: добавлена → granted; запрос возможен (API 33+) → allow; иначе подсказка «добавьте сами». */
export const tileState = (s: PermissionStatus | undefined, api: number): TileState =>
  s === 'granted' ? 'granted' : api >= TILE_REQUEST_API ? 'allow' : 'manual';

export type PermissionUiState = 'granted' | 'needs_action' | 'unavailable';

export const permissionUiState = (s: PermissionStatus | undefined): PermissionUiState =>
  s === 'granted' ? 'granted' : s === 'denied' ? 'needs_action' : 'unavailable';

/** Баннер §4.12: первое невыданное критичное право (уведомления, полноэкранные тревоги) или null. */
export const bannerKind = (st: Partial<Record<PermissionKind, PermissionStatus>> | null): PermissionKind | null =>
  (['notifications', 'fullScreenIntent'] as const).find((k) => st?.[k] === 'denied') ?? null;

/** §4.3.1: пользователь назначал SCRY ассистентом, а роль сброшена (переустановка) → баннер «вернуть». */
export const assistantLost = (wasAssigned: boolean, st: Partial<Record<PermissionKind, PermissionStatus>> | null): boolean =>
  wasAssigned && st?.assistant === 'denied';

/** c-reveal/c-scan макета: цикл 7 с, проявление и скан — 8%…36% цикла. В приложении — один проход при открытии шага 1. */
const LOGO_CYCLE_MS = 7000;
export const LOGO_ANIM = {
  delayMs: Math.round(LOGO_CYCLE_MS * 0.08),
  durationMs: Math.round(LOGO_CYCLE_MS * (0.36 - 0.08)),
} as const;

export type PermRowState = 'granted' | 'now' | 'next' | 'skipped' | 'unavailable';

/**
 * Шаг 3 «по одному»: строка на право. Первое невыданное и не пропущенное — `now` (его карточка), остальные невыданные — `next`.
 * `current` — это право и его номер (с 1); статус ещё не пришёл — все `next`, карточки нет.
 */
export function permissionRows(
  st: Partial<Record<PermissionKind, PermissionStatus>> | null,
  skipped: ReadonlySet<PermissionKind>,
): { rows: { kind: PermissionKind; state: PermRowState }[]; current: { kind: PermissionKind; n: number } | null } {
  let current: { kind: PermissionKind; n: number } | null = null;
  const rows = PERMISSION_ORDER.map((kind, i) => {
    if (!st) return { kind, state: 'next' as const };
    const ui = permissionUiState(st[kind]);
    if (ui !== 'needs_action') return { kind, state: ui };
    if (skipped.has(kind)) return { kind, state: 'skipped' as const };
    if (current) return { kind, state: 'next' as const };
    current = { kind, n: i + 1 };
    return { kind, state: 'now' as const };
  });
  return { rows, current };
}

/** Группа в подписи карточки права (макет Permissions). */
export const PERMISSION_GROUP: Record<PermissionKind, 'red_phone' | 'assistant' | 'bubble'> = {
  notifications: 'red_phone',
  fullScreenIntent: 'red_phone',
  dnd: 'red_phone',
  batteryOptimization: 'red_phone',
  assistant: 'assistant',
  overlay: 'bubble',
  tile: 'bubble',
};
