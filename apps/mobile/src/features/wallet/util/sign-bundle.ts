// Shared logic for signing a server bundle (Trade, Escape Hatch): batches, signature/transaction pairs, the signing outcome.
import type { TxBundle, TxConfirmResponse } from '@scry/shared';
import type { WalletPath } from './wallet-path';
import { isClientError, isSessionExpired } from '../../../lib/api/client';
import { isStatusUnknownFor } from './wallet-error';

/** Split into batches of at most `max` (max_transactions_per_request). */
export function planBatches<T>(items: T[], max: number): T[][] {
  const n = Math.max(1, Math.floor(max));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}

/**
 * Batches in order: an error, or a reply that does not match the batch size (empty/short without an error), stops the loop,
 * otherwise later batches' signatures would land on the wrong indexes. No batch is sent twice.
 */
export async function sendBatches<T>(batches: T[][], sendOne: (batch: T[]) => Promise<string[]>): Promise<{ sigs: string[]; error?: unknown }> {
  const sigs: string[] = [];
  for (const b of batches) {
    let got: string[];
    try {
      got = await sendOne(b);
    } catch (e) {
      return { sigs, error: e ?? new Error('wallet error') };
    }
    if (got.length > b.length) throw new Error('too many signatures');
    sigs.push(...got);
    if (got.length !== b.length) break;
  }
  return { sigs };
}

/** For txConfirm: signatures are a prefix of the bundle by index (fewer transactions means partial success). */
export function pairSignatures(bundle: TxBundle, sigs: string[]) {
  if (sigs.length > bundle.transactions.length) throw new Error('too many signatures');
  return sigs.map((signature, i) => ({ purpose: bundle.transactions[i].purpose, refId: bundle.transactions[i].refId, signature }));
}

/** 'unconfirmed': the server rejected txConfirm (4xx/401), so it does not know the signature and the guard is not tracked; a manual retry is needed. */
export type Confirm = 'confirmed' | 'failed' | 'unknown' | 'unconfirmed';
/** Execution of a buy from txConfirm (ADR-0024): the amount received and the fill price. */
export type Fill = NonNullable<ReturnType<typeof TxConfirmResponse.parse>['fill']>;
export type Outcome = { unknown: boolean; partial: boolean; confirms: Confirm[]; fill?: Fill };

/** A txConfirm rejection: 4xx/401 -> 'unconfirmed'; network, timeout, 5xx, unclear reply -> 'unknown' (pending). */
export function confirmFailure(e: unknown): Confirm {
  return isClientError(e) ? 'unconfirmed' : 'unknown';
}

export type ConfirmFn = (p: ReturnType<typeof pairSignatures>[number]) => Promise<Pick<ReturnType<typeof TxConfirmResponse.parse>, 'status' | 'fill'>>;

/** Picks up the `fill` of a confirmed buy from txConfirm replies; get() returns the latest one. */
export function trackFill(confirm: ConfirmFn) {
  let fill: Fill | undefined;
  const fn: ConfirmFn = async (p) => {
    const r = await confirm(p);
    if (p.purpose === 'buy' && r.status === 'confirmed' && r.fill) fill = r.fill;
    return r;
  };
  return { fn, get: () => fill };
}

async function confirmOne(confirm: ConfirmFn, p: Parameters<ConfirmFn>[0]): Promise<Confirm> {
  try {
    const { status } = await confirm(p);
    return status === 'confirmed' || status === 'failed' ? status : 'unknown';
  } catch (e) {
    return confirmFailure(e);
  }
}

/** txConfirm only for known signatures (a bundle prefix); with no signatures, no calls. A failure/unclear reply is 'unknown', not 'failed'. */
export async function confirmKnown(bundle: TxBundle, sigs: string[], confirm: ConfirmFn): Promise<Confirm[]> {
  return Promise.all(pairSignatures(bundle, sigs).map((p) => confirmOne(confirm, p)));
}

/** Manual retry: only txConfirm for the already known signatures and only for non-final ones; it does not send a transaction. */
export async function retryConfirm<R extends Outcome & { signatures: string[] }>(bundle: TxBundle, prev: R, confirm: ConfirmFn): Promise<R> {
  // Final confirmed/failed are not re-requested: txConfirm idempotency is not described in the contract.
  const pairs = pairSignatures(bundle, prev.signatures);
  const tr = trackFill(confirm);
  const confirms = await Promise.all(prev.confirms.map((c, i) => (c === 'confirmed' || c === 'failed' ? c : confirmOne(tr.fn, pairs[i]))));
  return { ...prev, confirms, fill: tr.get() ?? prev.fill };
}

/** A side callback (saving the memo, invalidation) must not turn a confirmed signature into an error. */
export function notifySafe<R>(cb: ((res: R) => void) | undefined, res: R): void {
  try {
    cb?.(res);
  } catch {
    /* the signing outcome matters more than the side effect */
  }
}

/** Retry + notification in one place: called from mutationFn, not from the mutate callback, which is lost on unmount (memoSignature would vanish). */
export async function retryAndNotify<R extends Outcome & { signatures: string[] }>(bundle: TxBundle, prev: R, confirm: ConfirmFn, onRetried?: (res: R) => void): Promise<R> {
  const res = await retryConfirm(bundle, prev, confirm);
  notifySafe(onRetried, res);
  return res;
}

/** confirm wrapper: session_expired (refresh rejected) -> onExpired, the error is rethrown (outcome 'unconfirmed'). */
export const watchSession = (confirm: ConfirmFn, onExpired: () => void): ConfirmFn => async (p) => {
  try {
    return await confirm(p);
  } catch (e) {
    if (isSessionExpired(e)) onExpired();
    throw e;
  }
};

/** The "Retry confirmation" button is needed: no known failure, and the server did not accept some of the signatures. */
export const needsRetry = (r: Outcome) => !r.confirms.includes('failed') && r.confirms.includes('unconfirmed');

/**
 * Outcome after signAndSend: `error` is what the wallet threw (undefined means no error), `sigs` are the received signatures.
 * "Status unknown" does not hide known signatures: confirm the prefix. A decline without signatures is rethrown. No retries.
 */
export async function settleSign(path: WalletPath, bundle: TxBundle, sigs: string[], error: unknown, confirm: ConfirmFn) {
  // MWA returned no error but fewer signatures than transactions: the wallet answered incompletely, so the outcome is unknown and Buy stays locked.
  const unknown = error !== undefined ? isStatusUnknownFor(path, error) : path === 'mwa' && sigs.length < bundle.transactions.length;
  if (error !== undefined && !unknown && !sigs.length) throw error;
  const tr = trackFill(confirm);
  const confirms = await confirmKnown(bundle, sigs, tr.fn);
  return {
    signatures: sigs,
    confirms,
    fill: tr.get(),
    partial: !unknown && sigs.length < bundle.transactions.length,
    unknown,
    walletError: error !== undefined && !unknown ? error : undefined,
  };
}

/** Signing outcome -> string key `<prefix>.partial|pending|failed|done` (Trade: `trade`, Escape Hatch: `guard`). */
export function outcomeKey(r: Outcome, prefix: string) {
  if (r.confirms.includes('failed')) return `${prefix}.failed`; // a known failure beats an unknown one
  if (r.confirms.includes('unconfirmed')) return 'sign.unconfirmed';
  if (r.unknown) return `${prefix}.pending`;
  if (r.partial) return `${prefix}.partial`;
  return `${prefix}.${r.confirms.includes('unknown') ? 'pending' : 'done'}`;
}

/** Outcome "sent, status unknown": the wallet did not confirm the send or the server did not confirm the signature. Decided from data, not from text. */
export const isPendingOutcome = (r: Outcome) => r.unknown || r.confirms.some((c) => c === 'unknown' || c === 'unconfirmed');

/** Whether the outcome can be reset when the input changes: not while the status is unclear (otherwise Buy unlocks = double purchase). */
export const canResetOutcome = (r?: Outcome) => !r || !isPendingOutcome(r);
