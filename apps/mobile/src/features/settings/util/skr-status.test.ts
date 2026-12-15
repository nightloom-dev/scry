import { describe, expect, it } from 'vitest';
import { formatSkr } from './skr-status';

describe('formatSkr', () => {
  it('atoms -> SKR', () => {
    expect(formatSkr('0', 6)).toBe('0');
    expect(formatSkr('1500000', 6)).toBe('1.5');
    expect(formatSkr('123456789012', 6)).toBe('123456.789');
    expect(formatSkr('1999999', 6)).toBe('1.9999');
    expect(formatSkr('5', 0)).toBe('5');
  });
});
