import type { QueryClient } from '@tanstack/react-query';

/** После подписи и после успешного повтора txConfirm: список Guard и позиции устарели. */
export const refreshGuards = (qc: QueryClient) => {
  void qc.invalidateQueries({ queryKey: ['guards'] });
  void qc.invalidateQueries({ queryKey: ['positions'] });
};
