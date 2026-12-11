// Коды MWA, когда пользователь закрыл выбор кошелька (не ошибка).
const CANCEL_CODES = new Set(['ERROR_ASSOCIATION_CANCELLED'])

/** Пользователь закрыл выбор кошелька — по `code` ошибки MWA, не по тексту. */
export const isWalletCanceled = (e: unknown) => CANCEL_CODES.has(String((e as { code?: unknown } | null)?.code ?? ''))
