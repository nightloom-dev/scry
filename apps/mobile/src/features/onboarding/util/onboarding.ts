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

/** Набор Red Phone (A-100): просится при первом Arm и при «Test call», не в онбординге. */
export const RED_PHONE_KINDS = ['fullScreenIntent', 'dnd', 'batteryOptimization'] as const satisfies readonly PermissionKind[];

/** Невыданные права набора плюс уведомления (без них не придёт даже обычный пуш), уведомления первыми; статус не пришёл — пусто (не мешаем действию). */
export const redPhoneMissing = (st: Partial<Record<PermissionKind, PermissionStatus>> | null): PermissionKind[] =>
  (['notifications', ...RED_PHONE_KINDS] as const).filter((k) => st?.[k] === 'denied');

/** Показать лист набора: есть невыданное и (для Arm, `once`) лист ещё не показывали. */
export const needsRedPhoneSheet = (missing: readonly unknown[], once: boolean, seen: boolean): boolean => missing.length > 0 && !(once && seen);

/** Петля жеста на шаге 1 (A-100): 4 с. */
export const GESTURE_MS = 4000;

const seg = (p: number, a: number, b: number): number => {
  'worklet';
  return Math.min(1, Math.max(0, (p - a) / (b - a)));
};

/**
 * Кадр петли «выделение → меню Scan with SCRY → шторка DANGER» по прогрессу цикла 0..1.
 * select — доля выделенного текста, menu — меню, tap — нажатие на пункт, sheet — шторка, fade — общая прозрачность.
 */
export function gestureFrame(p: number) {
  'worklet';
  return {
    select: seg(p, 0.05, 0.2),
    menu: seg(p, 0.22, 0.26) * (1 - seg(p, 0.4, 0.44)),
    tap: seg(p, 0.34, 0.36) * (1 - seg(p, 0.4, 0.44)),
    sheet: seg(p, 0.4, 0.5),
    fade: Math.min(seg(p, 0, 0.04), 1 - seg(p, 0.93, 1)),
  };
}

/** Кадр до старта цикла: строка без выделения, уже видна. */
export const GESTURE_FIRST = 0.04;

export const GESTURE_STATIC = 0.36;
