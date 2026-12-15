import { extractEntities } from '@scry/shared';
import type { PermissionKind, PermissionStatus } from '../../../../modules/scry-native';

export const STEPS = ['1', '2', '3'] as const;
export type Step = (typeof STEPS)[number];

export const parseStep = (s: string | undefined): Step => STEPS.find((x) => x === s) ?? '1';

/** Next route after a step (or a skip); after the last one, home. */
export const nextHref = (s: Step): string => {
  const i = STEPS.indexOf(s);
  return i < STEPS.length - 1 ? `/onboarding/${STEPS[i + 1]}` : '/scan';
};

/** First launch goes to onboarding, otherwise to the Scan tab (the app's home). */
export const initialHref = (done: boolean): string => (done ? '/scan' : '/onboarding/1');

/** A bare word (2-15 chars) is read as a ticker: `quill` -> `$quill`; anything else is kept as is. */
export const normalizeEntityText = (text: string): string => (/^[A-Za-z][A-Za-z0-9]{1,14}$/.test(text) ? '$' + text : text);

/** Step 1 field: address -> token X-Ray, ticker (with or without "$") -> ticker X-Ray; otherwise null. */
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

/** Order of the step 3 cards. The QS tile is not in the list: its state is `tileState`, and the request is a system dialog on API 33+. */
export const PERMISSION_ORDER: readonly PermissionKind[] = [
  'notifications',
  'fullScreenIntent',
  'dnd',
  'batteryOptimization',
  'assistant',
  'overlay',
];

/** First API where the tile can be offered via a system dialog (requestAddTileService); below it, manual only. */
const TILE_REQUEST_API = 33;
export type TileState = 'granted' | 'allow' | 'manual';

/** QS tile: added -> granted; request possible (API 33+) -> allow; otherwise an "add it yourself" hint. */
export const tileState = (s: PermissionStatus | undefined, api: number): TileState =>
  s === 'granted' ? 'granted' : api >= TILE_REQUEST_API ? 'allow' : 'manual';

export type PermissionUiState = 'granted' | 'needs_action' | 'unavailable';

export const permissionUiState = (s: PermissionStatus | undefined): PermissionUiState =>
  s === 'granted' ? 'granted' : s === 'denied' ? 'needs_action' : 'unavailable';

/** Banner: the first ungranted critical permission (notifications, full-screen alerts) or null. */
export const bannerKind = (st: Partial<Record<PermissionKind, PermissionStatus>> | null): PermissionKind | null =>
  (['notifications', 'fullScreenIntent'] as const).find((k) => st?.[k] === 'denied') ?? null;

/** The user had set SCRY as the assistant but the role was reset (reinstall) -> "restore" banner. */
export const assistantLost = (wasAssigned: boolean, st: Partial<Record<PermissionKind, PermissionStatus>> | null): boolean =>
  wasAssigned && st?.assistant === 'denied';

/** The design loops a 7 s cycle with the reveal and the scan over 8%...36% of it; the app plays that pass once when step 1 opens. */
const LOGO_CYCLE_MS = 7000;
export const LOGO_ANIM = {
  delayMs: Math.round(LOGO_CYCLE_MS * 0.08),
  durationMs: Math.round(LOGO_CYCLE_MS * (0.36 - 0.08)),
} as const;

/** Red Phone permission set: requested on the first Arm and on "Test call", not in onboarding. */
export const RED_PHONE_KINDS = ['fullScreenIntent', 'dnd', 'batteryOptimization'] as const satisfies readonly PermissionKind[];

/** Ungranted permissions of the set plus notifications (without them even a regular push does not arrive), notifications first; no status yet -> empty (do not block the action). */
export const redPhoneMissing = (st: Partial<Record<PermissionKind, PermissionStatus>> | null): PermissionKind[] =>
  (['notifications', ...RED_PHONE_KINDS] as const).filter((k) => st?.[k] === 'denied');

/** Show the Red Phone permissions sheet: something is not granted and (for Arm, `once`) the sheet was not shown yet. */
export const needsRedPhoneSheet = (missing: readonly unknown[], once: boolean, seen: boolean): boolean => missing.length > 0 && !(once && seen);

/** Gesture loop on step 1: 4 s. */
export const GESTURE_MS = 4000;

const seg = (p: number, a: number, b: number): number => {
  'worklet';
  return Math.min(1, Math.max(0, (p - a) / (b - a)));
};

/**
 * Loop frame "selection -> Scan with SCRY menu -> DANGER sheet" by cycle progress 0..1.
 * select is the share of selected text, menu is the menu, tap is the press on the item, sheet is the sheet, fade is the overall opacity.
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

/** Frame before the cycle starts: the line is visible, with no selection. */
export const GESTURE_FIRST = 0.04;

export const GESTURE_STATIC = 0.36;
