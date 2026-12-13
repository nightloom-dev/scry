import { describe, expect, it } from 'vitest';
import { chartLine, chartView, price1hOf } from './chart';

describe('chartView', () => {
  it('график: точки, first/last и % из одного отсортированного массива', () => {
    expect(chartView([[2000, 0.012], [0, 0.021]])).toEqual({
      points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], first: 0.021, last: 0.012, changePct: -42.9,
    });
    expect(chartView([[5, 1]]).points).toEqual([{ x: 0.5, y: 0.5 }]);
    expect(chartView([])).toEqual({ points: [], first: null, last: null, changePct: null });
  });
});

describe('chartLine', () => {
  it('x по ширине, y с отступами', () => {
    expect(chartLine([{ x: 0, y: 0 }, { x: 0.5, y: 1 }, { x: 1, y: 0.5 }], 100, 120)).toBe('0,6 50,114 100,60');
  });
});

describe('price1hOf', () => {
  it('price1hOf: меньше двух точек графика нет', () => {
    expect(price1hOf(undefined)).toBeNull()
    expect(price1hOf([[1, 1]])).toBeNull()
    expect(price1hOf([[1, 1], [2, 2]])).toHaveLength(2)
  })
});
