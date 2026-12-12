// Замок подписи (A-60): пока статус первой подписи неясен и blockhash жив, повтор покупки/Arm того же mint запрещён,
// даже если шторку закрыли и открыли (TradeCard/ArmGuardCard размонтируются и теряют итог).
import { canResetOutcome, type Outcome } from './sign-bundle';
import { classifyWalletError } from './wallet-error';

/** После этого срока blockhash подписанных транзакций протух: повтор безопасен, замок снимаем. */
export const LOCK_TTL_MS = 90_000;

export type SignLock = { signatures: string[]; at: number };

export const signLockKey = (cluster: string, mint: string) => ['sign-lock', cluster, mint] as const;

/** Живой замок или undefined (срок проверяется при чтении). */
export const activeLock = (lock: SignLock | undefined, now: number) => (lock && now - lock.at < LOCK_TTL_MS ? lock : undefined);

/** Подпись ушла в кошелёк, итога ещё нет: временный замок (карточку могут закрыть до прихода итога). */
export const beginLock = (now: number): SignLock => ({ signatures: [], at: now });

/** Новое значение замка по итогу подписи: нет итога — без изменений; итог можно сбросить (confirmed/failed) — снять; иначе поставить (срок идёт от первой отправки). */
export function nextLock(prev: SignLock | undefined, outcome: (Outcome & { signatures: string[] }) | undefined, now: number): SignLock | undefined {
  if (!outcome) return prev;
  if (canResetOutcome(outcome)) return undefined;
  // Срок идёт от первой отправки: от временного замка и при тех же подписях (даже истёкшем) — prev.at.
  const keep = prev && (activeLock(prev, now) || prev.signatures.join() === outcome.signatures.join());
  return { signatures: outcome.signatures, at: keep ? prev.at : now };
}

/** Замок снимается по ошибке, только если транзакция точно не ушла: отмена, отказ, -5 (кошелёк отказал до подписи). */
export const releasesOnError = (e: unknown) => { const k = classifyWalletError(e); return k === 'cancelled' || k === 'declined' || k === 'too-many'; };
