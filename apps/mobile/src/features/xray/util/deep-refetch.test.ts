import { vi } from 'vitest';
// query-core в node считает себя сервером (isServer) и не ставит таймеры; в RN window есть.
vi.hoisted(() => { (globalThis as { window?: unknown }).window = {}; });
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { deepRefetchInterval } from './xray-card';

// query-core в node считает себя сервером (isServer) и не ставит таймеры; в RN window есть.


beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Реальный QueryObserver с тем же refetchInterval, что у deep-запроса; ответы по очереди. */
function run(partials: boolean[]) {
  const qc = new QueryClient();
  const queryFn = vi.fn(async () => ({ verdict: { partial: partials[Math.min(queryFn.mock.calls.length - 1, partials.length - 1)] } }));
  const obs = new QueryObserver(qc, { queryKey: ['deep'], queryFn, refetchInterval: deepRefetchInterval });
  const off = obs.subscribe(() => {});
  return { queryFn, off };
}

describe('deep refetch при partial', () => {
  it('partial всё время: первый запрос и ровно 2 перезапроса через ~8 с', async () => {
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

  it('полный ответ после первого перезапроса — опрос стоп', async () => {
    const { queryFn, off } = run([true, false]);
    await vi.advanceTimersByTimeAsync(8_100);
    expect(queryFn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queryFn).toHaveBeenCalledTimes(2);
    off();
  });

  it('полный ответ сразу — без перезапросов', async () => {
    const { queryFn, off } = run([false]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queryFn).toHaveBeenCalledTimes(1);
    off();
  });

  it('нет данных (ошибка) — интервал выключен', () => {
    expect(deepRefetchInterval({ state: { dataUpdateCount: 0 } })).toBe(false);
  });
});
