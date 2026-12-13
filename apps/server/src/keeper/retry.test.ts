import { describe, expect, it } from 'vitest';
import type { AutoExitResult } from '../detector/detector.js';
import { RETRY_INTERVAL_MS, withRetry } from './retry.js';

const EXECUTED: AutoExitResult = { status: 'executed', stage: 'A', signature: 's', executionId: 'e', amountOut: 1n, latencyMs: 1, savedUsdEst: null };
const manual = (reason: string): AutoExitResult => ({ status: 'manual', reason });
const A = { incidentId: 'i', watchId: 'w' };

describe('withRetry (caller contract of autoExit)', () => {
  it('execution_in_progress twice, then executed: one result, three calls, 500 ms apart', async () => {
    const answers = [manual('execution_in_progress'), manual('execution_pending'), EXECUTED]; const sleeps: number[] = [];
    const r = await withRetry(async () => answers.shift()!, { sleep: async (ms) => { sleeps.push(ms); } })(A);
    expect(r).toEqual(EXECUTED);
    expect(answers).toHaveLength(0);
    expect(sleeps).toEqual([RETRY_INTERVAL_MS, RETRY_INTERVAL_MS]);
  });
  it('any other answer stops at once', async () => {
    let n = 0;
    expect(await withRetry(async () => { n++; return manual('watch_not_armed'); }, { sleep: async () => {} })(A)).toEqual(manual('watch_not_armed'));
    expect(n).toBe(1);
  });
  it('gives up after the deadline with the last answer', async () => {
    let now = 0, n = 0;
    const r = await withRetry(async () => { n++; return manual('execution_pending'); }, { clock: () => now, maxMs: 2000, sleep: async (ms) => { now += ms; } })(A);
    expect(r).toEqual(manual('execution_pending'));
    expect(n).toBe(5);
  });
  it('never throws', async () => {
    expect(await withRetry(async () => { throw new Error('boom'); })(A)).toEqual(manual('internal_error'));
  });
});
