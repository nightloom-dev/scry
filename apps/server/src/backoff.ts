/** Exponential backoff: `baseMs * 2^attempt` (attempt counts from 0), capped at `maxMs`. Callers add their own jitter. */
export const backoffMs = (baseMs: number, maxMs: number, attempt: number): number => Math.min(maxMs, baseMs * 2 ** attempt);
