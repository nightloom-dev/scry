// The mint account read of the deep X-Ray (scry-9t0.105): live, 3 of 8 deep requests lost it to the 4 s budget while the public RPC answers in tens of ms.
// Nothing remembered the answer, nothing retried it, and a late answer was thrown away. This keeps the call running past the budget, shares it between
// concurrent requests, tries once more after a failure and remembers a good answer for a short time.
import { within } from '../api/errors.js';
import type { MintAccount } from './deep.js';

export const MINT_MEMO_TTL_MS = 60_000;
export const MINT_CALL_LIMIT_MS = 15_000;
const MAX_ENTRIES = 500;

export function memoMintAccount(read: MintAccount, o: { now?: () => number; ttlMs?: number; limitMs?: number } = {}): MintAccount {
  const now = o.now ?? Date.now, ttlMs = o.ttlMs ?? MINT_MEMO_TTL_MS, limitMs = o.limitMs ?? MINT_CALL_LIMIT_MS;
  const memo = new Map<string, { p: ReturnType<MintAccount>; at: number }>();
  const once = (mint: string) => within(read(mint), limitMs, () => new Error('mint account timeout'));
  return (mint) => {
    const hit = memo.get(mint);
    if (hit && now() - hit.at < ttlMs) return hit.p;
    const p = once(mint).catch(() => once(mint)); // one more try after a failure; a bad answer is never kept
    p.catch(() => { if (memo.get(mint)?.p === p) memo.delete(mint); });
    if (memo.size >= MAX_ENTRIES) memo.delete(memo.keys().next().value!);
    memo.set(mint, { p, at: now() });
    return p;
  };
}
