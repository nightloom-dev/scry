import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { refreshGuards } from './refresh-guards';

describe('refreshGuards', () => {
  it('invalidates guards and positions, leaves other keys alone', () => {
    const qc = new QueryClient();
    qc.setQueryData(['guards', 'devnet', 'W'], []);
    qc.setQueryData(['positions', 'devnet', 'W'], []);
    qc.setQueryData(['receipts'], []);
    refreshGuards(qc);
    expect(qc.getQueryState(['guards', 'devnet', 'W'])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(['positions', 'devnet', 'W'])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(['receipts'])?.isInvalidated).toBe(false);
  });
});
