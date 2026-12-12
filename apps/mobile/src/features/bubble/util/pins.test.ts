import { describe, expect, it } from 'vitest';
import { MAX_PINS, applyBubbleEvent, bubbleCommand, refreshPin, togglePin } from './pins';

const pin = (mint: string) => ({ mint, level: 'CLEAN' as const, incidentLevel: 0 });

describe('togglePin', () => {
  it('закрепляет по порядку', () => {
    const r = togglePin(togglePin([], pin('a')).pins, pin('b'));
    expect(r.action).toBe('pinned');
    expect(r.pins.map((p) => p.mint)).toEqual(['a', 'b']);
  });
  it('повторный Pin открепляет', () => {
    const r = togglePin([pin('a'), pin('b')], pin('a'));
    expect(r.action).toBe('unpinned');
    expect(r.pins.map((p) => p.mint)).toEqual(['b']);
  });
  it('не больше 5: шестой — отказ, список прежний', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map(pin);
    expect(five).toHaveLength(MAX_PINS);
    const r = togglePin(five, pin('f'));
    expect(r.action).toBe('full');
    expect(r.pins).toBe(five);
  });
  it('при полном списке открепить можно', () => {
    expect(togglePin(['a', 'b', 'c', 'd', 'e'].map(pin), pin('c')).action).toBe('unpinned');
  });
});

describe('bubble', () => {
  it('bubbleCommand: show только при включённом и непустом списке', () => {
    expect(bubbleCommand(true, [pin('a')])).toBe('show');
    expect(bubbleCommand(true, [])).toBe('hide');
    expect(bubbleCommand(false, [pin('a')])).toBe('hide');
  });
  it('applyBubbleEvent: unpin фильтрует, hidden выключает и оставляет пины', () => {
    const s = { pins: [pin('a'), pin('b')], enabled: true };
    expect(applyBubbleEvent(s, { type: 'unpin', mint: 'a' })).toEqual({ pins: [pin('b')], enabled: true });
    expect(applyBubbleEvent(s, { type: 'hidden' })).toEqual({ pins: s.pins, enabled: false });
  });
  it('refreshPin: меняет level, без изменений — тот же массив', () => {
    const ps = [pin('a')];
    expect(refreshPin(ps, 'a', 'CLEAN')).toBe(ps);
    expect(refreshPin(ps, 'a', 'DANGER')[0]!.level).toBe('DANGER');
  });
});
