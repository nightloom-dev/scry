import { GuardStatus, Incident, Level, TokenStatus } from '@scry/shared';
import { describe, expect, it } from 'vitest';

import { en } from '../i18n/en';
import { ru } from '../i18n/ru';
import { CALL_BADGE, CHECK_BADGE, GUARD_BADGE, INCIDENT_BADGE, TOKEN_BADGE, toneShape, tokenBadge, UNRATED_BADGE, VERDICT_BADGE, verdictBadge } from './badge-view';
import { color, typography } from './tokens';

const all = [...Object.values(VERDICT_BADGE), ...Object.values(GUARD_BADGE), ...Object.values(CHECK_BADGE), ...Object.values(CALL_BADGE), ...Object.values(INCIDENT_BADGE), UNRATED_BADGE];

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

describe('GUARD_BADGE accessibility', () => {
  it('status icon and text have contrast >=3:1 against the badge background', () => {
    for (const v of Object.values(GUARD_BADGE)) expect(contrast(color[v.fg], color[v.bg])).toBeGreaterThanOrEqual(3);
  });
});

describe('badges v2', () => {
  it('every contract value has a view', () => {
    expect(Object.keys(VERDICT_BADGE).sort()).toEqual([...Level.options].sort());
    expect(Object.keys(GUARD_BADGE).sort()).toEqual([...GuardStatus.options].sort());
    expect(Object.keys(INCIDENT_BADGE).sort()).toEqual([...Incident.shape.status.options].sort());
    expect(Object.keys(TOKEN_BADGE).sort()).toEqual(TokenStatus.options.filter((s) => s !== 'UNKNOWN').sort());
  });

  it('verdict color is backed by shape: the three levels use different shapes', () => {
    expect(new Set(Object.values(VERDICT_BADGE).map((v) => v.shape)).size).toBe(3);
  });

  it('verdict without a level is Unrated; token UNKNOWN has no badge', () => {
    expect(verdictBadge(null)).toBe(UNRATED_BADGE);
    expect(verdictBadge('DANGER')).toBe(VERDICT_BADGE.DANGER);
    expect(tokenBadge('UNKNOWN')).toBeNull();
    expect(tokenBadge('CLONE')?.fg).toBe('danger');
  });

  it('text and color keys exist (en + ru)', () => {
    for (const v of [...all, ...Object.values(TOKEN_BADGE)]) {
      expect(en).toHaveProperty([v.labelKey]);
      expect(ru).toHaveProperty([v.labelKey]);
      expect(color).toHaveProperty([v.fg]);
      if ('bg' in v) expect(color).toHaveProperty([String(v.bg)]);
    }
  });

  it('label: uppercase, 0.08em of 11px = 0.88px; data/score use tabular-nums', () => {
    expect(typography.label).toMatchObject({ textTransform: 'uppercase', letterSpacing: 0.88 });
    expect(typography.data.fontVariant).toEqual(['tabular-nums']);
    expect(typography.score.fontVariant).toEqual(['tabular-nums']);
  });
});

describe('toneShape', () => {
  it('fact severity by shape, as in badges: danger square, caution triangle, clean circle, others no glyph', () => {
    expect(toneShape('danger')).toBe(VERDICT_BADGE.DANGER.shape);
    expect(toneShape('caution')).toBe(VERDICT_BADGE.CAUTION.shape);
    expect(toneShape('clean')).toBe(VERDICT_BADGE.CLEAN.shape);
    expect(toneShape('ink')).toBeNull();
  });
});
