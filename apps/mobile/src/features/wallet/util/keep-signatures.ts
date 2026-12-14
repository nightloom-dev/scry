import { withSent } from './wallet-error';
/**
 * MWA `transact` closes the session in a `finally` (protocol/lib/esm/index.native.js:303-305): an endSession failure ('Failed to end session',
 * SolanaMobileWalletAdapterModule.kt:216/220) overwrites an already successful return, so signatures were lost and the outcome read "failed".
 * `run` hands the signatures to `capture` right after the wallet answers; an error after that is only the session closing: return the signatures, log the error.
 * Without captured signatures the error is rethrown as is, but tagged with `sent`: `run` calls `markSent` right before
 * the signing request goes to the wallet; `sent=false` means the error came before the request (startSession, authorize), so it is not "status unknown". `classifyWalletError` reads the tag.
 */
export async function keepSignatures<T>(run: (capture: (sigs: T) => void, markSent: () => void) => Promise<unknown>): Promise<T> {
  let got: { sigs: T } | undefined;
  let sent = false;
  try {
    await run((sigs) => { got = { sigs }; }, () => { sent = true; });
  } catch (e) {
    if (!got) {
      throw withSent(e, sent);
    }
    console.warn('wallet: session close failed after signing', (e as { code?: unknown } | null)?.code); // code only, no message: it may carry addresses/tokens
  }
  if (!got) throw new Error('wallet: no signatures');
  return got.sigs;
}
