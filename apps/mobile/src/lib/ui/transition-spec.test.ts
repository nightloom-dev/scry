import { describe, expect, it } from 'vitest';

import { TRANSITION_MS } from './transition-spec';

describe('transition spec', () => {
  it('keeps every transition short', () => {
    for (const ms of Object.values(TRANSITION_MS)) {
      expect(ms).toBeGreaterThanOrEqual(100);
      expect(ms).toBeLessThanOrEqual(250);
    }
  });
});
