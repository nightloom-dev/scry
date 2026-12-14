// Badge look: verdict, Guard, price check, call, token status. Pure data, no React.
import type { GuardStatus, Incident, Level, TokenStatus } from '@scry/shared';

import { color } from './tokens';

export type Shape = 'circle' | 'triangle' | 'square' | 'diamond' | 'ring' | 'cross';
type Tone = keyof typeof color;

/** Filled with an icon: background `bg`, text and icon `fg`. */
export type BadgeView = { labelKey: string; shape: Shape; bg: Tone; fg: Tone };
/** Token status badge: line-strong border, no icon. */
export type TokenBadgeView = { labelKey: string; fg: Tone };

export const VERDICT_BADGE: Record<Level, BadgeView> = {
  CLEAN: { labelKey: 'xray.level.CLEAN', shape: 'circle', bg: 'cleanDim', fg: 'clean' },
  CAUTION: { labelKey: 'xray.level.CAUTION', shape: 'triangle', bg: 'cautionDim', fg: 'caution' },
  DANGER: { labelKey: 'xray.level.DANGER', shape: 'square', bg: 'dangerDim', fg: 'danger' },
};
/** Neutral stand-in for the verdict while the deep check is still running. */
export const CHECKING_BADGE: BadgeView = { labelKey: 'level.checking', shape: 'ring', bg: 'bg200', fg: 'inkMuted' };
/** No level: a neutral "Unrated". */
export const UNRATED_BADGE: BadgeView = { labelKey: 'level.unrated', shape: 'ring', bg: 'bg200', fg: 'inkMuted' };

export const GUARD_BADGE: Record<GuardStatus, BadgeView> = {
  ARMED: { labelKey: 'guard.status.ARMED', shape: 'circle', bg: 'cleanDim', fg: 'clean' },
  NEEDS_RESIGN: { labelKey: 'guard.status.NEEDS_RESIGN', shape: 'triangle', bg: 'cautionDim', fg: 'caution' },
  CALL_ONLY: { labelKey: 'guard.status.CALL_ONLY', shape: 'ring', bg: 'bg200', fg: 'inkMuted' },
  EXECUTED: { labelKey: 'guard.status.EXECUTED', shape: 'diamond', bg: 'infoDim', fg: 'info' },
  CANCELLED: { labelKey: 'guard.status.CANCELLED', shape: 'cross', bg: 'bg200', fg: 'inkFaint' },
};

/** Incident status (Incident screen): an auto exit is the same "Executed" as for Guard. */
export const INCIDENT_BADGE: Record<Incident['status'], BadgeView> = {
  auto_executed: GUARD_BADGE.EXECUTED,
  manual_needed: { labelKey: 'incident.status.manual_needed', shape: 'triangle', bg: 'cautionDim', fg: 'caution' },
  open: { labelKey: 'incident.status.open', shape: 'ring', bg: 'bg200', fg: 'inkMuted' },
  resolved: { labelKey: 'incident.status.resolved', shape: 'circle', bg: 'cleanDim', fg: 'clean' },
};

export type PriceCheck = 'OK' | 'WARN' | 'BLOCK';
export const CHECK_BADGE: Record<PriceCheck, BadgeView> = {
  OK: { labelKey: 'badge.check.OK', shape: 'circle', bg: 'cleanDim', fg: 'clean' },
  WARN: { labelKey: 'badge.check.WARN', shape: 'triangle', bg: 'cautionDim', fg: 'caution' },
  BLOCK: { labelKey: 'badge.check.BLOCK', shape: 'square', bg: 'dangerDim', fg: 'danger' },
};

export type CallStatus = 'RINGING' | 'ANSWERED' | 'DECLINED' | 'MISSED';
export const CALL_BADGE: Record<CallStatus, BadgeView> = {
  RINGING: { labelKey: 'badge.call.RINGING', shape: 'ring', bg: 'bg200', fg: 'ink' },
  ANSWERED: { labelKey: 'badge.call.ANSWERED', shape: 'circle', bg: 'cleanDim', fg: 'clean' },
  DECLINED: { labelKey: 'badge.call.DECLINED', shape: 'cross', bg: 'bg200', fg: 'inkMuted' },
  MISSED: { labelKey: 'badge.call.MISSED', shape: 'triangle', bg: 'cautionDim', fg: 'caution' },
};

/** UNKNOWN has no badge. */
export const TOKEN_BADGE: Record<Exclude<TokenStatus, 'UNKNOWN'>, TokenBadgeView> = {
  ORIGINAL: { labelKey: 'badge.token.ORIGINAL', fg: 'ink' },
  CLONE: { labelKey: 'badge.token.CLONE', fg: 'danger' },
  RWA: { labelKey: 'badge.token.RWA', fg: 'ink' },
  LAUNCHPAD: { labelKey: 'badge.token.LAUNCHPAD', fg: 'ink' },
  GRADUATED: { labelKey: 'badge.token.GRADUATED', fg: 'ink' },
};

/** Severity is not conveyed by color alone: a glyph as in the verdict badges, danger ■, caution ▲, clean ●; other tones have no glyph. */
export const toneShape = (tone: Tone): Shape | null => (tone === 'danger' ? 'square' : tone === 'caution' ? 'triangle' : tone === 'clean' ? 'circle' : null);

/** Verdict badge look by level (null/undefined: "Unrated"). */
export const verdictBadge = (level: Level | null | undefined): BadgeView => (level ? VERDICT_BADGE[level] : UNRATED_BADGE);
export const tokenBadge = (s: TokenStatus | null | undefined): TokenBadgeView | null => (s && s !== 'UNKNOWN' ? TOKEN_BADGE[s] : null);
