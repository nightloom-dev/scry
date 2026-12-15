import { describe, expect, it } from 'vitest';
import { MAX_PINS, applyBubbleEvent, bubbleCommand, refreshPin, togglePin } from './pins';

const pin = (mint: string) => ({ mint, level: 'CLEAN' as const, incidentLevel: 0 });

describe('togglePin', () => {
  it('pins in order', () => {
    const r = togglePin(togglePin([], pin('a')).pins, pin('b'));
    expect(r.action).toBe('pinned');
    expect(r.pins.map((p) => p.mint)).toEqual(['a', 'b']);
  });
  it('pinning again unpins', () => {
    const r = togglePin([pin('a'), pin('b')], pin('a'));
    expect(r.action).toBe('unpinned');
    expect(r.pins.map((p) => p.mint)).toEqual(['b']);
  });
  it('at most 5: the sixth is refused, list unchanged', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map(pin);
    expect(five).toHaveLength(MAX_PINS);
    const r = togglePin(five, pin('f'));
    expect(r.action).toBe('full');
    expect(r.pins).toBe(five);
  });
  it('unpinning works on a full list', () => {
    expect(togglePin(['a', 'b', 'c', 'd', 'e'].map(pin), pin('c')).action).toBe('unpinned');
  });
});

describe('bubble', () => {
  it('bubbleCommand: show only when enabled and the list is non-empty', () => {
    expect(bubbleCommand(true, [pin('a')])).toBe('show');
    expect(bubbleCommand(true, [])).toBe('hide');
    expect(bubbleCommand(false, [pin('a')])).toBe('hide');
  });
  it('applyBubbleEvent: unpin filters, hidden turns off and keeps the pins', () => {
    const s = { pins: [pin('a'), pin('b')], enabled: true };
    expect(applyBubbleEvent(s, { type: 'unpin', mint: 'a' })).toEqual({ pins: [pin('b')], enabled: true });
    expect(applyBubbleEvent(s, { type: 'hidden' })).toEqual({ pins: s.pins, enabled: false });
  });
  it('refreshPin: changes level; with no change returns the same array', () => {
    const ps = [pin('a')];
    expect(refreshPin(ps, 'a', 'CLEAN')).toBe(ps);
    expect(refreshPin(ps, 'a', 'DANGER')[0]!.level).toBe('DANGER');
  });
});
