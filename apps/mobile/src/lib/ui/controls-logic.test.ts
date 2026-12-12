import { describe, expect, it } from 'vitest';

import { factTone, HOLD_MS, sliderValue, thumbLeft } from './controls-logic';

describe('логика контролов v2', () => {
  it('удержание: 1.5 с (A-79)', () => {
    expect(HOLD_MS).toBe(1500);
  });

  it('слайдер: значение монотонно растёт по x и всегда в границах', () => {
    let prev = 15;
    for (let x = -20; x <= 320; x += 4) {
      const v = sliderValue(x, 300, 15, 60);
      expect(v).toBeGreaterThanOrEqual(prev);
      expect(v).toBeLessThanOrEqual(60);
      prev = v;
    }
    expect(sliderValue(8, 300, 15, 60)).toBe(15);
    expect(sliderValue(292, 300, 15, 60)).toBe(60);
  });

  it('слайдер 15–60: края, середина, вне трека; бегунок обратен значению', () => {
    expect(sliderValue(0, 300, 15, 60)).toBe(15);
    expect(sliderValue(300, 300, 15, 60)).toBe(60);
    expect(sliderValue(150, 300, 15, 60)).toBe(38);
    expect(sliderValue(-40, 300, 15, 60)).toBe(15);
    expect(sliderValue(10, 0, 15, 60)).toBe(15);
    expect(thumbLeft(15, 300, 15, 60)).toBe(0);
    expect(thumbLeft(60, 300, 15, 60)).toBe(284);
    expect(sliderValue(thumbLeft(35, 300, 15, 60) + 8, 300, 15, 60)).toBe(35);
  });

  it('тон факта по серьёзности', () => {
    expect(factTone('critical')).toBe('danger');
    expect(factTone('warn')).toBe('caution');
    expect(factTone('info')).toBe('ink');
    expect(factTone('positive')).toBe('ink');
  });
});
