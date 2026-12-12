import { extractEntities } from '@scry/shared';
import type { PermissionKind, PermissionStatus } from '../../../../modules/scry-native';

export const STEPS = ['1', '2', '3'] as const;
export type Step = (typeof STEPS)[number];

export const parseStep = (s: string | undefined): Step => STEPS.find((x) => x === s) ?? '1';

/** Следующий маршрут после шага (или пропуска); после последнего — главная. */
export const nextHref = (s: Step): string => {
  const i = STEPS.indexOf(s);
  return i < STEPS.length - 1 ? `/onboarding/${STEPS[i + 1]}` : '/shields';
};

/** Первый запуск → онбординг, иначе вкладка «Щиты». */
export const initialHref = (done: boolean): string => (done ? '/shields' : '/onboarding/1');

/** Поле шага 1: адрес → X-Ray токена, тикер (с «$» или без) → X-Ray тикера; иначе null. */
export function entityHref(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const bare = /^[A-Za-z][A-Za-z0-9]{1,14}$/.test(text) ? '$' + text : text;
  for (const e of extractEntities(bare)) {
    if (e.kind === 'address') return `/xray/token/${e.ocrVariants?.[0] ?? e.value}`;
    if (e.kind === 'ticker') return `/xray/ticker/${e.symbol}`;
  }
  return null;
}

/** Порядок карточек шага 3 (§4.12). Плитка — системная, из приложения не запрашивается. */
export const PERMISSION_ORDER: readonly PermissionKind[] = [
  'notifications',
  'fullScreenIntent',
  'dnd',
  'batteryOptimization',
  'assistant',
  'overlay',
];

export type PermissionUiState = 'granted' | 'needs_action' | 'unavailable';

export const permissionUiState = (s: PermissionStatus | undefined): PermissionUiState =>
  s === 'granted' ? 'granted' : s === 'denied' ? 'needs_action' : 'unavailable';

/** Баннер §4.12: первое невыданное критичное право (уведомления, полноэкранные тревоги) или null. */
export const bannerKind = (st: Partial<Record<PermissionKind, PermissionStatus>> | null): PermissionKind | null =>
  (['notifications', 'fullScreenIntent'] as const).find((k) => st?.[k] === 'denied') ?? null;

/** §4.3.1: пользователь назначал SCRY ассистентом, а роль сброшена (переустановка) → баннер «вернуть». */
export const assistantLost = (wasAssigned: boolean, st: Partial<Record<PermissionKind, PermissionStatus>> | null): boolean =>
  wasAssigned && !!st && st.assistant !== undefined && st.assistant !== 'granted';
