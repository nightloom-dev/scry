import { describe, expect, it } from 'vitest';

import { loadState } from './load-state';

describe('loadState', () => {
  it('pending wins over everything, so a block never shows empty before its data', () => {
    expect(loadState({ pending: true, failed: false, count: 0 })).toBe('loading');
    expect(loadState({ pending: true, failed: true, count: 3 })).toBe('loading');
  });
  it('failure is not empty', () => {
    expect(loadState({ pending: false, failed: true, count: 0 })).toBe('error');
  });
  it('empty only after a successful load with no rows', () => {
    expect(loadState({ pending: false, failed: false, count: 0 })).toBe('empty');
    expect(loadState({ pending: false, failed: false, count: 2 })).toBe('data');
  });
});
