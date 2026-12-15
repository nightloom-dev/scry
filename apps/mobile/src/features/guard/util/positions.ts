// Wallet positions: parsing getTokenAccountsByOwner and splitting into "rated" / "spam and not rated".
import type { Verdict } from '@scry/shared';

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
// Limitation: verdicts are requested only for the first 20 mints (one X-Ray request per mint); the rest are "not rated". Batch once the server has a positions endpoint.
export const MAX_VERDICTS = 20;

export type Position = { mint: string; amount: number };

type ParsedAccount = { account?: { data?: { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmountString?: string } } } } } };

/** kit-RPC responses (`{value}`, one per program) -> positions with amount > 0; a mint across several accounts is summed, ordered by amount descending. No `value` is an error. */
export function parseTokenAccounts(responses: unknown[]): Position[] {
  const byMint = new Map<string, Position>();
  for (const r of responses) {
    const value = (r as { value?: ParsedAccount[] } | null)?.value;
    if (!Array.isArray(value)) throw new Error('bad getTokenAccountsByOwner response');
    for (const a of value) {
      const info = a.account?.data?.parsed?.info;
      const amount = Number(info?.tokenAmount?.uiAmountString ?? 0);
      if (!info?.mint || !(amount > 0)) continue;
      byMint.set(info.mint, { mint: info.mint, amount: (byMint.get(info.mint)?.amount ?? 0) + amount });
    }
  }
  return [...byMint.values()].sort((x, y) => y.amount - x.amount);
}

export type Rated<P> = P & { verdict: Verdict };

/** Rated - has a verdict and it is not UNKNOWN; the rest (error/no data/UNKNOWN/over the limit) is spam/not rated. */
export function splitPositions<P extends { mint: string }>(positions: P[], verdicts: Record<string, Verdict | undefined>) {
  const rated: Rated<P>[] = [];
  const spam: P[] = [];
  for (const p of positions) {
    const verdict = verdicts[p.mint];
    if (verdict && verdict.status !== 'UNKNOWN') rated.push({ ...p, verdict });
    else spam.push(p);
  }
  return { rated, spam };
}
