import type { AutoExit, AutoExitResult } from '../detector/detector.js';
import { KEEPER_CONFIRM_WAIT_MS } from './keeper.js';

export const RETRY_INTERVAL_MS = 500;
export const RETRY_MARGIN_MS = 5_000; // on top of the keeper's own confirmation wait
/** Answers after which the keeper's own contract says "call again": another call holds the execution, or it is not confirmed yet. */
const AGAIN = new Set(['execution_in_progress', 'execution_pending']);

/**
 * The caller contract of `autoExit` in one place: on `execution_in_progress` / `execution_pending` call again every
 * RETRY_INTERVAL_MS, stop at the first other answer or after KEEPER_CONFIRM_WAIT_MS + RETRY_MARGIN_MS, return the last answer.
 * Never throws. A repeat never sends a second transaction: the keeper resolves its earlier row by signature.
 */
export function withRetry(autoExit: AutoExit, o: { sleep?: (ms: number) => Promise<void>; clock?: () => number; maxMs?: number } = {}): AutoExit {
  const sleep = o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const clock = o.clock ?? Date.now;
  const maxMs = o.maxMs ?? KEEPER_CONFIRM_WAIT_MS + RETRY_MARGIN_MS;
  return async (a) => {
    const deadline = clock() + maxMs;
    for (;;) {
      const r: AutoExitResult = await autoExit(a).catch(() => ({ status: 'manual' as const, reason: 'internal_error' }));
      if (r.status !== 'manual' || !AGAIN.has(r.reason) || clock() >= deadline) return r;
      await sleep(RETRY_INTERVAL_MS);
    }
  };
}
