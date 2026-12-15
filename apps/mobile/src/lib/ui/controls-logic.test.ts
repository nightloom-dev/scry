import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { factTone, HOLD_MS, loopRuns, sliderValue, startHold, thumbLeft } from './controls-logic';

describe('controls v2 logic', () => {
  it('hold lasts 1.5 s', () => {
    expect(HOLD_MS).toBe(1500);
  });

  it('slider: value grows monotonically with x and stays in bounds', () => {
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

  it('slider 15-60: edges, middle, off the track; thumbLeft round-trips through sliderValue', () => {
    expect(sliderValue(0, 300, 15, 60)).toBe(15);
    expect(sliderValue(300, 300, 15, 60)).toBe(60);
    expect(sliderValue(150, 300, 15, 60)).toBe(38);
    expect(sliderValue(-40, 300, 15, 60)).toBe(15);
    expect(sliderValue(10, 0, 15, 60)).toBe(15);
    expect(thumbLeft(15, 300, 15, 60)).toBe(0);
    expect(thumbLeft(60, 300, 15, 60)).toBe(284);
    expect(sliderValue(thumbLeft(35, 300, 15, 60) + 8, 300, 15, 60)).toBe(35);
  });

  it('fact tone by severity', () => {
    expect(factTone('critical')).toBe('danger');
    expect(factTone('warn')).toBe('caution');
    expect(factTone('info')).toBe('ink');
    expect(factTone('positive')).toBe('ink');
  });

  it('loop runs only when focused and without reduced motion', () => {
    expect(loopRuns(false, true)).toBe(true);
    expect(loopRuns(false, false)).toBe(false);
    expect(loopRuns(true, true)).toBe(false);
  });

  describe('startHold (fake timers)', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('reduced: fill in steps of 1/3, 2/3, 1, confirm at 1.5 s', () => {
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

    it('not reduced: no fill steps; cancel before 1.5 s prevents confirm', () => {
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
