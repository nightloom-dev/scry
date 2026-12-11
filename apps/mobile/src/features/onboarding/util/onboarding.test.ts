import { describe, expect, it } from 'vitest';
import { en } from '../../../lib/i18n/en';
import { PERMISSION_ORDER, entityHref, initialHref, nextHref, parseStep, permissionUiState, showFullScreenBanner } from './onboarding';

const MINT = 'So11111111111111111111111111111111111111112';

describe('онбординг §4.12', () => {
  it('порядок шагов и пропуск ведут дальше, после 3 — на главную', () => {
    expect(nextHref('1')).toBe('/onboarding/2');
    expect(nextHref('2')).toBe('/onboarding/3');
    expect(nextHref('3')).toBe('/shields');
    expect(parseStep('x')).toBe('1');
    expect(parseStep('3')).toBe('3');
  });
  it('первый запуск → онбординг', () => {
    expect(initialHref(false)).toBe('/onboarding/1');
    expect(initialHref(true)).toBe('/shields');
  });
  it('адрес и тикер → X-Ray, мусор → null', () => {
    expect(entityHref(MINT)).toBe(`/xray/token/${MINT}`);
    expect(entityHref(' $BONK ')).toBe('/xray/ticker/BONK');
    expect(entityHref('bonk')).toBe('/xray/ticker/bonk');
    expect(entityHref('')).toBeNull();
    expect(entityHref('hello world')).toBeNull();
  });
  it('права: порядок по §4.12, маппинг статусов, баннер', () => {
    expect(PERMISSION_ORDER.slice(0, 2)).toEqual(['notifications', 'fullScreenIntent']);
    expect(new Set(PERMISSION_ORDER).size).toBe(6);
    for (const k of PERMISSION_ORDER) expect(en).toHaveProperty([`permissions.${k}.title`]);
    expect(permissionUiState('granted')).toBe('granted');
    expect(permissionUiState('denied')).toBe('needs_action');
    expect(permissionUiState('unavailable')).toBe('unavailable');
    expect(permissionUiState(undefined)).toBe('unavailable');
    expect(showFullScreenBanner({ fullScreenIntent: 'denied' })).toBe(true);
    expect(showFullScreenBanner({ fullScreenIntent: 'granted' })).toBe(false);
    expect(showFullScreenBanner(null)).toBe(false);
  });
});
