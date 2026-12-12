import { describe, expect, it } from 'vitest';
import { en } from '../../../lib/i18n/en';
import { LOGO_ANIM, PERMISSION_GROUP, permissionRows, PERMISSION_ORDER, entityHref, initialHref, nextHref, parseStep, permissionUiState, bannerKind, assistantLost, tileState } from './onboarding';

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
    expect(entityHref(MINT.replace('1', 'l'))).toBe(`/xray/token/${MINT}`);
    expect(entityHref('hello world')).toBeNull();
  });
  it('права: порядок по §4.12, маппинг статусов, баннер', () => {
    expect(PERMISSION_ORDER).toEqual(['notifications', 'fullScreenIntent', 'dnd', 'batteryOptimization', 'assistant', 'overlay']);
    expect(new Set(PERMISSION_ORDER).size).toBe(6);
    for (const k of PERMISSION_ORDER) expect(en).toHaveProperty([`permissions.${k}.title`]);
    expect(permissionUiState('granted')).toBe('granted');
    expect(permissionUiState('denied')).toBe('needs_action');
    expect(permissionUiState('unavailable')).toBe('unavailable');
    expect(permissionUiState(undefined)).toBe('unavailable');
    expect(bannerKind({ fullScreenIntent: 'denied' })).toBe('fullScreenIntent');
    expect(bannerKind({ notifications: 'denied', fullScreenIntent: 'denied' })).toBe('notifications');
    expect(bannerKind({ notifications: 'granted', fullScreenIntent: 'granted' })).toBeNull();
    expect(bannerKind(null)).toBeNull();
  });
});

describe('assistantLost', () => {
  it('assigned and not granted -> show', () => expect(assistantLost(true, { assistant: 'denied' })).toBe(true));
  it('never assigned -> no', () => expect(assistantLost(false, { assistant: 'denied' })).toBe(false));
  it('granted -> no', () => expect(assistantLost(true, { assistant: 'granted' })).toBe(false));
  it('unavailable -> no', () => expect(assistantLost(true, { assistant: 'unavailable' })).toBe(false));
  it('status not loaded -> no', () => expect(assistantLost(true, null)).toBe(false));
});

describe('плитка QS', () => {
  it('добавлена — granted; API 33+ — можно запросить; ниже — вручную', () => {
    expect(tileState('granted', 30)).toBe('granted');
    expect(tileState('denied', 33)).toBe('allow');
    expect(tileState('denied', 32)).toBe('manual');
    expect(tileState(undefined, 34)).toBe('allow');
  });
});

describe('шаг 3: права по одному', () => {
  it('первое невыданное — now, остальные — next; выданные и недоступные сохраняют статус', () => {
    const { rows, current } = permissionRows({ notifications: 'granted', fullScreenIntent: 'denied', dnd: 'denied', batteryOptimization: 'unavailable', assistant: 'denied', overlay: 'denied' }, new Set());
    expect(rows.map((r) => r.state)).toEqual(['granted', 'now', 'next', 'unavailable', 'next', 'next']);
    expect(current).toEqual({ kind: 'fullScreenIntent', n: 2 });
  });
  it('пропущенное уступает карточку следующему; всё выдано или пропущено — карточки нет', () => {
    const st = { notifications: 'denied', fullScreenIntent: 'denied', dnd: 'granted', batteryOptimization: 'granted', assistant: 'granted', overlay: 'granted' } as const;
    expect(permissionRows(st, new Set(['notifications'])).rows.slice(0, 2).map((x) => x.state)).toEqual(['skipped', 'now']);
    expect(permissionRows(st, new Set(['notifications', 'fullScreenIntent'])).current).toBeNull();
  });
  it('статус не загружен — карточки нет, все next', () => {
    const r = permissionRows(null, new Set());
    expect(r.current).toBeNull();
    expect(r.rows.every((x) => x.state === 'next')).toBe(true);
  });
  it('у каждого права есть группа и тексты карточки в en', () => {
    for (const k of PERMISSION_ORDER) {
      expect(PERMISSION_GROUP).toHaveProperty([k]);
      expect(en).toHaveProperty([`permissions.${k}.title`]);
      expect(en).toHaveProperty([`permissions.${k}.desc`]);
    }
  });
});

describe('анимация логотипа c-reveal/c-scan', () => {
  it('доли ключевых кадров макета: старт 8% и конец 36% цикла 7 с', () => {
    expect(LOGO_ANIM).toEqual({ delayMs: 560, durationMs: 1960 });
  });
});
