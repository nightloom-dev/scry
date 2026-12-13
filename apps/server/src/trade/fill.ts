// Numbers for the mobile design (ADR-0024): "Fee ≈" of a quote and the fill of a confirmed buy. Lamports and atoms stay BigInt until the last division.
import type { Signature } from '@solana/kit';
import { WSOL } from '../dex/damm-v2.js';
import type { Rpc } from '../rpc/client.js';

/** USD of a lamport amount at the reference SOL price; null when the price is unknown. */
export const lamportsUsd = (lamports: bigint, solUsd: number | null): number | null => (solUsd === null ? null : (Number(lamports) / 1e9) * solUsd);

type Bal = { accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string; decimals: number } };
type Tx = {
  transaction: { message: { accountKeys: ({ pubkey: string } | string)[] } };
  meta: { err: unknown; fee: bigint; preBalances: bigint[]; postBalances: bigint[]; preTokenBalances?: Bal[] | null; postTokenBalances?: Bal[] | null } | null;
} | null;

/**
 * What a confirmed buy really gave the wallet, from the transaction's own metadata (one getTransaction call). The wallet must be the fee payer.
 * Tokens: the wallet's token balances after minus before, summed per mint over all its accounts (Token and Token-2022 alike); exactly one mint
 * (not wSOL) must have grown, else null. USD spent: (fee payer lamports + lamports of every token account the wallet owns) before, minus the same
 * after, minus `meta.fee` (as swapsim.ts counts), so wrap/unwrap and closed or new accounts net out. A Jupiter tip counts as spent (it is in `feeUsd` too).
 * `solUsd(mint)` is the reference SOL price (the quote's cached one); priceUsd is null without it or without a positive spend. Null when it cannot be read.
 */
export async function fillOf(rpc: Rpc, signature: string, wallet: string, solUsd: (mint: string) => Promise<number | null>, timed: <T>(c: { send(): Promise<T> }) => Promise<T>): Promise<{ outUi: number; priceUsd: number | null } | null> {
  try {
    const tx = (await timed(rpc.getTransaction(signature as Signature, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }) as unknown as { send(): Promise<Tx> }));
    const m = tx?.meta;
    if (!tx || !m || m.err) return null;
    const key = tx.transaction.message.accountKeys[0];
    if ((typeof key === 'string' ? key : key?.pubkey) !== wallet) return null;
    const pre = (m.preTokenBalances ?? []).filter((b) => b.owner === wallet), post = (m.postTokenBalances ?? []).filter((b) => b.owner === wallet);
    const delta = new Map<string, { atoms: bigint; decimals: number }>();
    const add = (b: Bal, sign: bigint) => {
      const d = delta.get(b.mint) ?? { atoms: 0n, decimals: b.uiTokenAmount.decimals };
      d.atoms += sign * BigInt(b.uiTokenAmount.amount);
      delta.set(b.mint, d);
    };
    post.forEach((b) => add(b, 1n));
    pre.forEach((b) => add(b, -1n));
    const grown = [...delta].filter(([mint, d]) => mint !== WSOL && d.atoms > 0n);
    if (grown.length !== 1) return null;
    const [mint, got] = grown[0]!;
    const outUi = Number(got.atoms) / 10 ** got.decimals;
    const held = (lam: bigint[], bals: Bal[]) => bals.reduce((s, b) => s + (lam[b.accountIndex] ?? 0n), lam[0]!);
    const spent = held(m.preBalances, pre) - held(m.postBalances, post) - m.fee;
    const sol = spent > 0n ? await solUsd(mint).catch(() => null) : null;
    const usd = lamportsUsd(spent > 0n ? spent : 0n, sol);
    return { outUi, priceUsd: usd !== null && outUi > 0 ? usd / outUi : null };
  } catch {
    return null;
  }
}
