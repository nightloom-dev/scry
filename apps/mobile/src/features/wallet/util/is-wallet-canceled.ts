// Коды MWA, когда пользователь закрыл выбор кошелька (не ошибка).
const CANCEL_CODES = new Set([
  'ERROR_ASSOCIATION_CANCELLED',
  // MWA 3.0.2 (native handleError) кладёт текст в code.
  'Session not established: Local association cancelled by user',
  // Seeker Connect (SeekerConnectError.code, ADR-0012): закрыл выбор кошелька / отказал в авторизации.
  'cancelled',
  'authorization-declined',
])

/** Пользователь закрыл выбор кошелька — по `code` ошибки MWA, не по тексту. */
export const isWalletCanceled = (e: unknown) => CANCEL_CODES.has(String((e as { code?: unknown } | null)?.code ?? ''))
