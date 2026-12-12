import { describe, expect, it } from 'vitest';
import { chartView } from './chart';

describe('chartView', () => {
  it('график: точки, first/last и % из одного отсортированного массива', () => {
    expect(chartView([[2000, 0.012], [0, 0.021]])).toEqual({
      points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], first: 0.021, last: 0.012, changePct: -42.9,
    });
    expect(chartView([[5, 1]]).points).toEqual([{ x: 0.5, y: 0.5 }]);
    expect(chartView([])).toEqual({ points: [], first: null, last: null, changePct: null });
  });
});
