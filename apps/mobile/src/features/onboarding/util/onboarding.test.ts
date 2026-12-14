import { describe, expect, it } from 'vitest';
import { en } from '../../../lib/i18n/en';
import { LOGO_ANIM, GESTURE_FIRST, GESTURE_MS, GESTURE_STATIC, gestureFrame, needsRedPhoneSheet, redPhoneMissing, RED_PHONE_KINDS, PERMISSION_ORDER, entityHref, initialHref, nextHref, parseStep, permissionUiState, bannerKind, assistantLost, tileState } from './onboarding';

const MINT = 'So11111111111111111111111111111111111111112';

describe('onboarding', () => {
  it('step order and skip lead onward, after 3 go home', () => {
    expect(nextHref('1')).toBe('/onboarding/2');
    expect(nextHref('2')).toBe('/onboarding/3');
    expect(nextHref('3')).toBe('/scan');
    expect(parseStep('x')).toBe('1');
    expect(parseStep('3')).toBe('3');
  });
  it('first launch -> onboarding', () => {
    expect(initialHref(false)).toBe('/onboarding/1');
    expect(initialHref(true)).toBe('/scan');
  });
  it('address and ticker -> X-Ray, junk -> null', () => {
    expect(entityHref(MINT)).toBe(`/xray/token/${MINT}`);
    expect(entityHref(' $BONK ')).toBe('/xray/ticker/BONK');
    expect(entityHref('bonk')).toBe('/xray/ticker/bonk');
    expect(entityHref('')).toBeNull();
    expect(entityHref(MINT.replace('1', 'l'))).toBe(`/xray/token/${MINT}`);
    expect(entityHref('hello world')).toBeNull();
  });
  it('permissions: order, status mapping, banner', () => {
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

describe('QS tile', () => {
  it('added - granted; API 33+ - can request; below - manual', () => {
    expect(tileState('granted', 30)).toBe('granted');
    expect(tileState('denied', 33)).toBe('allow');
    expect(tileState('denied', 32)).toBe('manual');
    expect(tileState(undefined, 34)).toBe('allow');
  });
});

describe('Red Phone permissions are not requested in onboarding', () => {
  it('the set is full-screen, DND, battery; only notifications stays in onboarding', () => {
    expect(RED_PHONE_KINDS).toEqual(['fullScreenIntent', 'dnd', 'batteryOptimization']);
    for (const k of PERMISSION_ORDER) {
      expect(en).toHaveProperty([`permissions.${k}.title`]);
      expect(en).toHaveProperty([`permissions.${k}.desc`]);
    }
  });
  it('ungranted in the set: denied only; no status - empty', () => {
    expect(redPhoneMissing({ fullScreenIntent: 'denied', dnd: 'granted', batteryOptimization: 'unavailable', notifications: 'denied' })).toEqual(['notifications', 'fullScreenIntent']);
    expect(redPhoneMissing({ notifications: 'granted', dnd: 'denied' })).toEqual(['dnd']);
    expect(redPhoneMissing(null)).toEqual([]);
  });
  it('sheet: Arm once, test call every time, all granted - no sheet', () => {
    expect(needsRedPhoneSheet(['dnd'], true, false)).toBe(true);
    expect(needsRedPhoneSheet(['dnd'], true, true)).toBe(false);
    expect(needsRedPhoneSheet(['dnd'], false, true)).toBe(true);
    expect(needsRedPhoneSheet([], false, false)).toBe(false);
  });
});

describe('step 1 gesture loop', () => {
  it('selection -> menu -> tap -> sheet in order; the sheet holds longer than 1.5 s; cycle edges are transparent', () => {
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
  it('static frame: menu with Scan with SCRY highlighted, sheet closed', () => {
    const f = gestureFrame(GESTURE_STATIC);
    expect([f.select, f.menu, f.tap, f.sheet, f.fade]).toEqual([1, 1, 1, 0, 1]);
  });
});

describe('logo reveal/scan animation', () => {
  it('key frame fractions: start at 8% and end at 36% of the 7 s cycle', () => {
    expect(LOGO_ANIM).toEqual({ delayMs: 560, durationMs: 1960 });
  });
});
