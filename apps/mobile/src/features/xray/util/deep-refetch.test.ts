import { vi } from 'vitest';
// In node, query-core assumes it runs on a server (isServer) and sets no timers; in RN window exists.
vi.hoisted(() => { (globalThis as { window?: unknown }).window = {}; });
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { deepRefetchInterval, deepRefining } from './xray-card';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A real QueryObserver with the same refetchInterval as the deep query; responses are served in order. */
function run(partials: (boolean | 'throw')[]) {
  const qc = new QueryClient(); // as in app-providers: default retry
  const queryFn = vi.fn(async () => {
    const p = partials[Math.min(queryFn.mock.calls.length - 1, partials.length - 1)];
    if (p === 'throw') throw new Error('502');
    return { verdict: { partial: p } };
  });
  const obs = new QueryObserver(qc, { queryKey: ['deep'], queryFn, refetchInterval: deepRefetchInterval });
  // As in useBaseQuery: the listener fires only when a read field changes; we read the same fields as use-xray-token.
  const tracked = obs.trackResult(obs.getCurrentResult());
  void tracked.data;
  let refining = deepRefining(tracked, qc.getQueryState(['deep']));
  const off = obs.subscribe((r) => { refining = deepRefining(r, qc.getQueryState(['deep'])); });
  return { queryFn, off, refining: () => refining };
}

describe('deep refetch on partial', () => {
  it('partial every time: the first request and exactly 2 refetches about 8 s apart', async () => {
    const { queryFn, off } = run([true]);
    await vi.advanceTimersByTimeAsync(0);
    expect(queryFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(7_900);
    expect(queryFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(queryFn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(queryFn).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queryFn).toHaveBeenCalledTimes(3);
    off();
  });

  it('a full response after the first refetch stops polling', async () => {
    const { queryFn, off } = run([true, false]);
    await vi.advanceTimersByTimeAsync(8_100);
    expect(queryFn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queryFn).toHaveBeenCalledTimes(2);
    off();
  });

  it('a full response right away needs no refetch', async () => {
    const { queryFn, off } = run([false]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queryFn).toHaveBeenCalledTimes(1);
    off();
  });

  it('deep fails (502) after partial: the request count is bounded, not endless', async () => {
    const { queryFn, off } = run([true, 'throw']);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const n = queryFn.mock.calls.length;
    expect(n).toBe(1 + 4 * 2);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(queryFn).toHaveBeenCalledTimes(n);
    off();
  });

  it('the "refining" state clears when polling ends: partial, then 502', async () => {
    const q = run([true, 'throw']);
    await vi.advanceTimersByTimeAsync(100);
    expect(q.refining()).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(q.refining()).toBe(false);
    q.off();
  });

  it('the "refining" state clears when polling ends: three identical partials', async () => {
    const q = run([true]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(q.queryFn).toHaveBeenCalledTimes(3);
    expect(q.refining()).toBe(false);
    q.off();
  });

  it('deep failed at once with no data: no polling beyond retry', async () => {
    const { queryFn, off } = run(['throw']);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(queryFn).toHaveBeenCalledTimes(4);
    off();
  });
});
