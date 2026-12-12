// Замок подписи (A-60): пока статус первой подписи неясен и blockhash жив, повтор покупки/Arm того же mint запрещён,
// даже если шторку закрыли и открыли (TradeCard/ArmGuardCard размонтируются и теряют итог).
import { canResetOutcome, type Outcome } from './sign-bundle';
import { classifyWalletError } from './wallet-error';

/** После этого срока blockhash подписанных транзакций протух: повтор безопасен, замок снимаем. */
export const LOCK_TTL_MS = 90_000;

/** `tag` — необязательная метка владельца замка (Щиты: статус Guard на момент подписи; замок не держит строку, когда статус в списке сменился). */
export type SignLock = { signatures: string[]; at: number; tag?: string };

/** `id` — mint (Trade/Arm), `guard:<id>` (Щиты, Exit) или `exit:<incident>`: одна модель, разные пространства имён. */
export const signLockKey = (cluster: string, id: string) => ['sign-lock', cluster, id] as const;

/** Живой замок или undefined (срок проверяется при чтении). */
export const activeLock = (lock: SignLock | undefined, now: number) => (lock && now - lock.at < LOCK_TTL_MS ? lock : undefined);

/** Подпись ушла в кошелёк, итога ещё нет: временный замок (карточку могут закрыть до прихода итога). */
export const beginLock = (now: number, tag?: string): SignLock => ({ signatures: [], at: now, ...(tag ? { tag } : {}) });

/** Новое значение замка по итогу подписи: нет итога — без изменений; итог можно сбросить (confirmed/failed) — снять; иначе поставить (срок идёт от первой отправки). */
export function nextLock(prev: SignLock | undefined, outcome: (Outcome & { signatures: string[] }) | undefined, now: number): SignLock | undefined {
  if (!outcome) return prev;
  if (canResetOutcome(outcome)) {
    // С тегом (Щиты) чистый confirmed не снимает замок: список ещё может показывать старый статус, строку разблокирует его смена или TTL. снимает только полный failed (частичный держит замок подтверждённых).
    return prev?.tag && !outcome.confirms.every((c) => c === 'failed') ? prev : undefined;
  }
  // Срок идёт от первой отправки: от временного замка и при тех же подписях (даже истёкшем) — prev.at.
  const keep = prev && (activeLock(prev, now) || prev.signatures.join() === outcome.signatures.join());
  return { signatures: outcome.signatures, at: keep ? prev.at : now, ...(prev?.tag ? { tag: prev.tag } : {}) };
}

/** Замок снимается по ошибке, только если транзакция точно не ушла: отмена, отказ, -5 (кошелёк отказал до подписи). */
export const releasesOnError = (e: unknown) => { const k = classifyWalletError(e); return k === 'cancelled' || k === 'declined' || k === 'too-many' || (e as { sent?: unknown } | null)?.sent === false; };
