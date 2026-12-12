/**
 * MWA `transact` закрывает сессию в `finally` (protocol/lib/esm/index.native.js:303-305): сбой endSession ('Failed to end session',
 * SolanaMobileWalletAdapterModule.kt:216/220) затирает уже успешный return — подписи терялись, итог «не удалось» (A-63).
 * `run` отдаёт подписи в `capture` сразу после ответа кошелька; ошибка после этого — только закрытие сессии: подписи возвращаем, ошибку логируем.
 * Без полученных подписей ошибка пробрасывается как есть, но помеченной `sent` (A-63): `run` зовёт `markSent` прямо перед
 * запросом подписи в кошелёк; `sent=false` — ошибка до запроса (startSession, authorize) — не «статус неизвестен», `classifyWalletError` читает метку.
 */
export async function keepSignatures<T>(run: (capture: (sigs: T) => void, markSent: () => void) => Promise<unknown>): Promise<T> {
  let got: { sigs: T } | undefined;
  let sent = false;
  try {
    await run((sigs) => { got = { sigs }; }, () => { sent = true; });
  } catch (e) {
    if (!got) {
      if (e && typeof e === 'object' && Object.isExtensible(e)) { (e as { sent?: boolean }).sent = sent; throw e; }
      throw Object.assign(new Error(String((e as { message?: unknown } | null)?.message ?? (e as { code?: unknown } | null)?.code ?? e)), { code: (e as { code?: unknown } | null)?.code, sent, cause: e });
    }
    console.warn('wallet: session close failed after signing', (e as { code?: unknown } | null)?.code); // без текста: адреса/токены
  }
  if (!got) throw new Error('wallet: no signatures');
  return got.sigs;
}
