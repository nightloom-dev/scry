import { vi } from 'vitest';
// query-core в node считает себя сервером (isServer) и не ставит таймеры; в RN window есть.
vi.hoisted(() => { (globalThis as { window?: unknown }).window = {}; });
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { deepRefetchInterval, deepRefining } from './xray-card';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Реальный QueryObserver с тем же refetchInterval, что у deep-запроса; ответы по очереди. */
function run(partials: (boolean | 'throw')[]) {
  const qc = new QueryClient(); // как в app-providers: retry по умолчанию
  const queryFn = vi.fn(async () => {
    const p = partials[Math.min(queryFn.mock.calls.length - 1, partials.length - 1)];
    if (p === 'throw') throw new Error('502');
    return { verdict: { partial: p } };
  });
  const obs = new QueryObserver(qc, { queryKey: ['deep'], queryFn, refetchInterval: deepRefetchInterval });
  // Как useBaseQuery: слушатель зовётся только при смене прочитанных полей; читаем то же, что use-xray-token.
  const tracked = obs.trackResult(obs.getCurrentResult());
  void tracked.data;
  let refining = deepRefining(tracked, qc.getQueryState(['deep']));
  const off = obs.subscribe((r) => { refining = deepRefining(r, qc.getQueryState(['deep'])); });
  return { queryFn, off, refining: () => refining };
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

  it('deep упал (502) после partial: число запросов ограничено, а не бесконечно', async () => {
    const { queryFn, off } = run([true, 'throw']);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const n = queryFn.mock.calls.length;
    expect(n).toBe(1 + 4 * 2);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(queryFn).toHaveBeenCalledTimes(n);
    off();
  });

  it('«уточняем» гаснет после конца опроса: partial, потом 502', async () => {
    const q = run([true, 'throw']);
    await vi.advanceTimersByTimeAsync(100);
    expect(q.refining()).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(q.refining()).toBe(false);
    q.off();
  });

  it('«уточняем» гаснет после конца опроса: три одинаковых partial', async () => {
    const q = run([true]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(q.queryFn).toHaveBeenCalledTimes(3);
    expect(q.refining()).toBe(false);
    q.off();
  });

  it('deep сразу упал, данных нет — опроса нет сверх retry', async () => {
    const { queryFn, off } = run(['throw']);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(queryFn).toHaveBeenCalledTimes(4);
    off();
  });
});
