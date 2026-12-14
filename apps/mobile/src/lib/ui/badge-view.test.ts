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

describe('доступность GUARD_BADGE', () => {
  it('иконка и текст статуса дают контраст >=3:1 с плашкой', () => {
    for (const v of Object.values(GUARD_BADGE)) expect(contrast(color[v.fg], color[v.bg])).toBeGreaterThanOrEqual(3);
  });
});

describe('бейджи Components v2', () => {
  it('вид есть для каждого значения контракта', () => {
    expect(Object.keys(VERDICT_BADGE).sort()).toEqual([...Level.options].sort());
    expect(Object.keys(GUARD_BADGE).sort()).toEqual([...GuardStatus.options].sort());
    expect(Object.keys(INCIDENT_BADGE).sort()).toEqual([...Incident.shape.status.options].sort());
    expect(Object.keys(TOKEN_BADGE).sort()).toEqual(TokenStatus.options.filter((s) => s !== 'UNKNOWN').sort());
  });

  it('§11.5: цвет вердикта дублируется формой — формы трёх уровней разные', () => {
    expect(new Set(Object.values(VERDICT_BADGE).map((v) => v.shape)).size).toBe(3);
  });

  it('вердикт без уровня — Unrated; UNKNOWN токена — без бейджа', () => {
    expect(verdictBadge(null)).toBe(UNRATED_BADGE);
    expect(verdictBadge('DANGER')).toBe(VERDICT_BADGE.DANGER);
    expect(tokenBadge('UNKNOWN')).toBeNull();
    expect(tokenBadge('CLONE')?.fg).toBe('danger');
  });

  it('ключи текста и цвета существуют (en + ru)', () => {
    for (const v of [...all, ...Object.values(TOKEN_BADGE)]) {
      expect(en).toHaveProperty([v.labelKey]);
      expect(ru).toHaveProperty([v.labelKey]);
      expect(color).toHaveProperty([v.fg]);
      if ('bg' in v) expect(color).toHaveProperty([String(v.bg)]);
    }
  });

  it('label: uppercase, 0.08em от 11px = 0.88px; data/score — tabular-nums', () => {
    expect(typography.label).toMatchObject({ textTransform: 'uppercase', letterSpacing: 0.88 });
    expect(typography.data.fontVariant).toEqual(['tabular-nums']);
    expect(typography.score.fontVariant).toEqual(['tabular-nums']);
  });
});

describe('toneShape', () => {
  it('тяжесть факта формой, как в бейджах: danger ■, caution ▲, clean ●, остальное без глифа', () => {
    expect(toneShape('danger')).toBe(VERDICT_BADGE.DANGER.shape);
    expect(toneShape('caution')).toBe(VERDICT_BADGE.CAUTION.shape);
    expect(toneShape('clean')).toBe(VERDICT_BADGE.CLEAN.shape);
    expect(toneShape('ink')).toBeNull();
  });
});
