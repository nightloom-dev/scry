import { describe, expect, it } from 'vitest';

import { factTone, HOLD_MS, holdProgress, sliderValue, thumbLeft } from './controls-logic';

describe('логика контролов v2', () => {
  it('удержание: 1.5 с, прогресс линеен и ограничен', () => {
    expect(HOLD_MS).toBe(1500);
    expect(holdProgress(0)).toBe(0);
    expect(holdProgress(750)).toBe(0.5);
    expect(holdProgress(1500)).toBe(1);
    expect(holdProgress(9000)).toBe(1);
    expect(holdProgress(-5)).toBe(0);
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
