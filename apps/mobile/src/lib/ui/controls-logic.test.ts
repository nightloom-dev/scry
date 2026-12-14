import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { factTone, HOLD_MS, loopRuns, sliderValue, startHold, thumbLeft } from './controls-logic';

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

  it('цикл идёт только в фокусе и без reduced motion', () => {
    expect(loopRuns(false, true)).toBe(true);
    expect(loopRuns(false, false)).toBe(false);
    expect(loopRuns(true, true)).toBe(false);
  });

  describe('startHold (фейковые таймеры)', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('reduced: заливка ступенями 1/3, 2/3, 1, подтверждение на 1.5 с', () => {
      const steps: number[] = [];
      const done = vi.fn();
      startHold(true, (p) => steps.push(p), done);
      vi.advanceTimersByTime(499);
      expect(steps).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(steps).toEqual([1 / 3]);
      vi.advanceTimersByTime(500);
      expect(steps).toEqual([1 / 3, 2 / 3]);
      expect(done).not.toHaveBeenCalled();
      vi.advanceTimersByTime(500);
      expect(steps).toEqual([1 / 3, 2 / 3, 1]);
      expect(done).toHaveBeenCalledOnce();
    });

    it('не reduced: ступеней нет, подтверждение на 1.5 с; отмена гасит всё', () => {
      const set = vi.fn();
      const done = vi.fn();
      const cancel = startHold(false, set, done);
      vi.advanceTimersByTime(HOLD_MS - 1);
      expect(set).not.toHaveBeenCalled();
      cancel();
      vi.advanceTimersByTime(HOLD_MS);
      expect(done).not.toHaveBeenCalled();
    });
  });
});
