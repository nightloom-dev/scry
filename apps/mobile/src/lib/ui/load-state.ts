export type LoadState = 'loading' | 'error' | 'empty' | 'data';

/** What a data block shows. `pending` means no data yet and a fetch is running: a refetch with data on screen is not loading. */
export function loadState({ pending, failed, count }: { pending: boolean; failed: boolean; count: number }): LoadState {
  if (pending) return 'loading';
  if (failed) return 'error';
  return count ? 'data' : 'empty';
}
