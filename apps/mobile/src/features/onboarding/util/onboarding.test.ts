import { describe, expect, it } from 'vitest';
import { en } from '../../../lib/i18n/en';
import { LOGO_ANIM, GESTURE_FIRST, GESTURE_MS, GESTURE_STATIC, gestureFrame, needsRedPhoneSheet, redPhoneMissing, RED_PHONE_KINDS, PERMISSION_ORDER, entityHref, initialHref, nextHref, parseStep, permissionUiState, bannerKind, assistantLost, tileState } from './onboarding';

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

describe('A-100: набор Red Phone не в онбординге', () => {
  it('набор — полноэкранные, DND, батарея; в онбординге остаётся только notifications', () => {
    expect(RED_PHONE_KINDS).toEqual(['fullScreenIntent', 'dnd', 'batteryOptimization']);
    for (const k of PERMISSION_ORDER) {
      expect(en).toHaveProperty([`permissions.${k}.title`]);
      expect(en).toHaveProperty([`permissions.${k}.desc`]);
    }
  });
  it('невыданное в наборе: только denied; статус не пришёл — пусто', () => {
    expect(redPhoneMissing({ fullScreenIntent: 'denied', dnd: 'granted', batteryOptimization: 'unavailable', notifications: 'denied' })).toEqual(['notifications', 'fullScreenIntent']);
    expect(redPhoneMissing({ notifications: 'granted', dnd: 'denied' })).toEqual(['dnd']);
    expect(redPhoneMissing(null)).toEqual([]);
  });
  it('лист: Arm — один раз, тестовый звонок — каждый раз, всё выдано — без листа', () => {
    expect(needsRedPhoneSheet(['dnd'], true, false)).toBe(true);
    expect(needsRedPhoneSheet(['dnd'], true, true)).toBe(false);
    expect(needsRedPhoneSheet(['dnd'], false, true)).toBe(true);
    expect(needsRedPhoneSheet([], false, false)).toBe(false);
  });
});

describe('петля жеста шага 1', () => {
  it('выделение → меню → нажатие → шторка по порядку; шторка держится дольше 1,5 с; края цикла прозрачны', () => {
    expect(gestureFrame(0).fade).toBe(0);
    expect(gestureFrame(GESTURE_FIRST).fade).toBe(1);
    expect(gestureFrame(GESTURE_FIRST).select).toBe(0);
    expect(gestureFrame(0.15).select).toBeGreaterThan(0);
    expect(gestureFrame(0.15).menu).toBe(0);
    expect(gestureFrame(0.3).menu).toBe(1);
    expect(gestureFrame(0.3).tap).toBe(0);
    expect(gestureFrame(0.36).tap).toBe(1);
    expect(gestureFrame(0.5).sheet).toBe(1);
    expect(gestureFrame(0.5).menu).toBe(0);
    expect((0.93 - 0.5) * GESTURE_MS).toBeGreaterThan(1500);
    expect(gestureFrame(1).fade).toBe(0);
  });
  it('статичный кадр: меню с подсвеченным Scan with SCRY, шторка закрыта', () => {
    const f = gestureFrame(GESTURE_STATIC);
    expect([f.select, f.menu, f.tap, f.sheet, f.fade]).toEqual([1, 1, 1, 0, 1]);
  });
});

describe('анимация логотипа c-reveal/c-scan', () => {
  it('доли ключевых кадров макета: старт 8% и конец 36% цикла 7 с', () => {
    expect(LOGO_ANIM).toEqual({ delayMs: 560, durationMs: 1960 });
  });
});
