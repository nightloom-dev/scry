import type { QueryClient } from '@tanstack/react-query';

/** After signing and after a successful txConfirm retry: the Guard list and positions are stale. */
export const refreshGuards = (qc: QueryClient) => {
  void qc.invalidateQueries({ queryKey: ['guards'] });
  void qc.invalidateQueries({ queryKey: ['positions'] });
};
