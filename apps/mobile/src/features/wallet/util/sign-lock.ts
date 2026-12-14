// Sign lock: while the status of the first signing is unclear and the blockhash is still alive, a repeat Buy/Arm of the same mint is forbidden,
// even if the sheet is closed and reopened (TradeCard/ArmGuardCard unmount and lose the outcome).
import { canResetOutcome, type Outcome } from './sign-bundle';
import { classifyWalletError } from './wallet-error';

/** After this period the signed transactions' blockhash has expired: a retry is safe and the lock is released. */
export const LOCK_TTL_MS = 90_000;

/** `tag` is an optional owner label for the lock (Shields: the Guard status at signing time; the lock does not hold the row once the status in the list changes). */
export type SignLock = { signatures: string[]; at: number; tag?: string };

/** `id` is a mint (Trade/Arm), `guard:<id>` (Shields, Exit) or `exit:<incident>`: one model, different namespaces. */
export const signLockKey = (cluster: string, id: string) => ['sign-lock', cluster, id] as const;

/** The live lock or undefined (expiry is checked on read). */
export const activeLock = (lock: SignLock | undefined, now: number) => (lock && now - lock.at < LOCK_TTL_MS ? lock : undefined);

/** The signing request went to the wallet but there is no outcome yet: a temporary lock (the card may be closed before the outcome arrives). */
export const beginLock = (now: number, tag?: string): SignLock => ({ signatures: [], at: now, ...(tag ? { tag } : {}) });

/** New lock value for a signing outcome: no outcome leaves it unchanged; a resettable outcome (confirmed/failed) releases it; otherwise set it (the expiry counts from the first send). */
export function nextLock(prev: SignLock | undefined, outcome: (Outcome & { signatures: string[] }) | undefined, now: number): SignLock | undefined {
  if (!outcome) return prev;
  if (canResetOutcome(outcome)) {
    // With a tag (Shields) a clean confirmed does not release the lock: the list may still show the old status, so the row is unlocked by its status change or the TTL. Only a full failed releases it (a partial one keeps the lock for the confirmed ones).
    return prev?.tag && !outcome.confirms.every((c) => c === 'failed') ? prev : undefined;
  }
  // The expiry counts from the first send: keep prev.at while the lock is active (including the temporary one) and for the same signatures even if the lock has expired.
  const keep = prev && (activeLock(prev, now) || prev.signatures.join() === outcome.signatures.join());
  return { signatures: outcome.signatures, at: keep ? prev.at : now, ...(prev?.tag ? { tag: prev.tag } : {}) };
}

/** The lock is released on error only if the transaction certainly did not go out: cancel, decline, -5 (the wallet refused before signing). */
export const releasesOnError = (e: unknown) => { const k = classifyWalletError(e); return k === 'cancelled' || k === 'declined' || k === 'too-many' || (e as { sent?: unknown } | null)?.sent === false; };
