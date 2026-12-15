import { describe, expect, it } from 'vitest';

import { TRANSITION_MS, transitionMs } from './transition-spec';

describe('transition spec', () => {
  it('keeps every transition short and the exit under the e2e stale-node limit', () => {
    for (const ms of Object.values(TRANSITION_MS)) expect(ms).toBeGreaterThanOrEqual(100);
    expect(TRANSITION_MS.layout).toBeLessThanOrEqual(250);
    expect(TRANSITION_MS.enter).toBeLessThanOrEqual(250);
    expect(TRANSITION_MS.exit).toBeLessThanOrEqual(150);
  });

  it('is instant with reduced motion', () => {
    expect(transitionMs('layout', true)).toBe(0);
    expect(transitionMs('layout', false)).toBe(TRANSITION_MS.layout);
  });
});
