const msg = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'string' ? e : String((e as { message?: unknown } | null)?.message ?? ''))
const code = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? '')

/** Пользователь закрыл выбор кошелька — это не ошибка. */
export const isWalletCanceled = (e: unknown) =>
  code(e) === 'ERROR_ASSOCIATION_CANCELLED' ||
  code(e).includes('Local association cancelled by user') ||
  msg(e).includes('CancellationException') ||
  msg(e).includes('Local association cancelled by user')
