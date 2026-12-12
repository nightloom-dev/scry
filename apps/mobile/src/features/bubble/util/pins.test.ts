import { describe, expect, it } from 'vitest';
import { MAX_PINS, togglePin } from './pins';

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
