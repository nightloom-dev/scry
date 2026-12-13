// Simulation of the Jupiter buy transaction before it is handed to the app (scry-9t0.72): what the wallet would really lose and receive.
import { address, getAddressDecoder, getAddressEncoder, getBase64Encoder, type Address } from '@solana/kit';
import { type Rpc, timedRpc } from '../rpc/client.js';
import { simulateRaw } from './market.js';
import { ata, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, readUintLE, rentExempt } from './tx.js';
import { MAX_PRIORITY_FEE_LAMPORTS, type Lookup } from './jupiter.js';
import { WSOL } from '../dex/damm-v2.js';

/** Network fee per signature, lamports (the transaction has exactly one signer: swapTxProblem). */
export const NETWORK_FEE_LAMPORTS = 5_000n;
/** Most accounts one getMultipleAccounts call (and the simulation's `accounts`) may name. The writable accounts and the lookup tables share the one call, so together they may not exceed it. */
/** Slack over the base fee and the priority-fee ceiling a simulated `fee` may carry, lamports. */
export const FEE_SLACK_LAMPORTS = 10_000n;
export const MAX_WRITABLE = 100;
export const ADDRESS_LOOKUP_TABLE_PROGRAM = 'AddressLookupTab1e1111111111111111111111111';
/** Address Lookup Table account: a 56-byte header (type, deactivation slot, last extended slot, start index, authority option, padding), then 32-byte addresses. */
const ALT_HEADER = 56;

const min = (x: bigint, y: bigint) => (x < y ? x : y);
type Raw = { data: readonly [string, string]; owner: string; lamports: bigint } | null | undefined;
type Tok = { mint: string; owner: string; amount: bigint; delegate: string | null; delegatedAmount: bigint; closeAuthority: string | null };
type Acc = { lamports: bigint; owner: string; data: Uint8Array; tok: Tok | null };
export type SwapSim = { ok: true; consumed: bigint } | { ok: false; problem: string };

const b64 = getBase64Encoder();
const addr = getAddressDecoder();

/**
 * Token account by the documented SPL layout (no codec package is installed): mint at 0, owner 32, amount 64 (u64 LE), delegate COption at 72
 * (u32 tag, key at 76), delegated amount at 121 (u64), state at 108 (1 initialized, 2 frozen), close authority COption at 129 (key at 133). A Token account is exactly 165 bytes
 * (a mint is 82, a multisig 355); a Token-2022 account is at least 165 and, when longer, has account type 2 at byte 165. Anything else, or
 * state 0, is not a token account (null); a bad option tag or state throws.
 */
function tokenOf(owner: string, d: Uint8Array): Tok | null {
  if (owner !== TOKEN_PROGRAM && owner !== TOKEN_2022_PROGRAM) return null;
  if (d.length < 165 || (owner === TOKEN_PROGRAM ? d.length !== 165 : d.length > 165 && d[165] !== 2)) return null;
  if (d[108] === 0) return null;
  if (d[108] !== 1 && d[108] !== 2) throw new Error('bad token state');
  const opt = (at: number) => {
    const tag = readUintLE(d, at, 4);
    if (tag > 1n) throw new Error('bad option tag');
    return tag === 1n ? addr.decode(d.subarray(at + 4, at + 36)) : null;
  };
  return { mint: addr.decode(d.subarray(0, 32)), owner: addr.decode(d.subarray(32, 64)), amount: readUintLE(d, 64, 8), delegate: opt(72), delegatedAmount: readUintLE(d, 121, 8), closeAuthority: opt(129) };
}
function decodeAcc(r: Raw): Acc | null {
  if (r === null) return null;
  if (!r || typeof r.lamports !== 'bigint' || !Array.isArray(r.data) || r.data[1] !== 'base64' || typeof r.owner !== 'string') throw new Error('malformed account');
  const data = new Uint8Array(b64.encode(r.data[0]));
  return { lamports: r.lamports, owner: r.owner, data, tok: tokenOf(r.owner, data) };
}

/**
 * An account outside the wallet's token accounts: if its data held the wallet's 32 bytes at some offsets before, it must exist after, keep its owner program and
 * hold the same bytes at each of those offsets (it may grow or shrink beyond them), and its lamports may not fall (0 = closed). An account that did not exist before, or never held the key, is not judged.
 */
function keyProblem(b: Acc | null | undefined, a: Acc | null | undefined, key: Buffer): string | null {
  if (!b) return null;
  const d = Buffer.from(b.data.buffer, b.data.byteOffset, b.data.length);
  const at: number[] = [];
  for (let i = d.indexOf(key); i >= 0; i = d.indexOf(key, i + 1)) at.push(i);
  if (at.length === 0) return null;
  if (!a) return 'account holding the wallet key closed';
  if (a.owner !== b.owner) return 'account holding the wallet key reassigned';
  if (a.lamports === 0n) return 'account holding the wallet key closed'; // a drained account may keep its data (stake, nonce)
  if (a.lamports < b.lamports) return 'account holding the wallet key lost lamports';
  const e = Buffer.from(a.data.buffer, a.data.byteOffset, a.data.length);
  return at.every((i) => e.subarray(i, i + 32).equals(key)) ? null : 'wallet key removed from an account';
}

/**
 * Two RPC calls in one round: the state before of the wallet and every writable account of the transaction (getMultipleAccounts), and the
 * simulation of `tx` with the state after of the same list. `writable[0]` is the wallet. Refuses (problem = a fixed word, never an upstream text) unless
 *  - every lookup table the message uses, read in the same call, is owned by the Address Lookup Table program and holds at every loaded index the address the answer claimed (`lookups`);
 *  - the wallet is still owned by the System program with no data;
 *  - U = the token accounts owned by the wallet (before or after): SOL of the wallet plus the lamports of U (an existing account counts min(after, before), a new output account min(after, its rent-exempt minimum), any other new one 0) falls by at most inLamports + the fee of the simulation's own answer (`fee`; without one: network fee + the priority fee estimate);
 *  - every non-wSOL account of U keeps at least its tokens and keeps its owner, and no account of U gains a delegate or close authority it did not have or a larger delegated amount;
 *  - every other writable account that held the wallet's key before still holds it, same owner (`keyProblem`);
 *  - the wallet's associated account of the output mint is in U after, holds that mint, and gained at least `minOut`.
 * Never throws.
 */
export async function simulateSwap(rpc: Rpc, o: { tx: string; wallet: string; mint: string; tokenProgram: string; inLamports: bigint; minOut: bigint; priorityFee: bigint; writable: string[]; lookups: Lookup[]; budgetMs: number }): Promise<SwapSim> {
  try {
    const tables = o.lookups.map((l) => l.table);
    if (o.writable.length + tables.length > MAX_WRITABLE) return { ok: false, problem: 'too many writable accounts' };
    const list = o.writable.map((a) => address(a)) as Address[];
    const outAta = await ata(address(o.wallet), address(o.mint), address(o.tokenProgram));
    const t0 = Date.now();
    const [pre, first] = await Promise.all([
      timedRpc(rpc.getMultipleAccounts([...list, ...tables.map((t) => address(t))], { encoding: 'base64', commitment: 'confirmed' }), o.budgetMs),
      simulateRaw(rpc, o.tx, list, o.budgetMs),
    ]);
    // the state before and the simulation must come from the same slot or the simulation from a later one: a simulation older than the read is run once more, with minContextSlot = the slot of the read
    const readSlot = pre.context?.slot;
    if (typeof readSlot !== 'bigint' || typeof first.context?.slot !== 'bigint') return { ok: false, problem: 'malformed answer' };
    const again = first.context.slot < readSlot ? await simulateRaw(rpc, o.tx, list, o.budgetMs - (Date.now() - t0), readSlot) : first;
    if (typeof again.context?.slot !== 'bigint' || again.context.slot < readSlot) return { ok: false, problem: 'simulation older than the state before' };
    const sim = again.value;
    if (sim.err) return { ok: false, problem: 'simulation failed' };
    const consumed = sim.unitsConsumed;
    if (typeof consumed !== 'bigint' || consumed <= 0n || pre.value.length !== list.length + tables.length || sim.accounts?.length !== list.length) return { ok: false, problem: 'malformed answer' };
    const tableAccs = (pre.value as unknown as Raw[]).slice(list.length);
    for (const [k, l] of o.lookups.entries()) {
      const t = tableAccs[k];
      if (!t || t.owner !== ADDRESS_LOOKUP_TABLE_PROGRAM || !Array.isArray(t.data) || t.data[1] !== 'base64') return { ok: false, problem: 'lookup table unusable' };
      const d = new Uint8Array(b64.encode(t.data[0]));
      if (d.length < ALT_HEADER || (d.length - ALT_HEADER) % 32 !== 0) return { ok: false, problem: 'lookup table unusable' };
      for (const e of l.entries) {
        const at = ALT_HEADER + 32 * e.index;
        if (at + 32 > d.length || addr.decode(d.subarray(at, at + 32)) !== e.address) return { ok: false, problem: 'lookup table differs from the answer' };
      }
    }
    const fee = (sim as { fee?: unknown }).fee;
    if (fee != null && (typeof fee !== 'bigint' || fee < 0n || fee > NETWORK_FEE_LAMPORTS + MAX_PRIORITY_FEE_LAMPORTS + FEE_SLACK_LAMPORTS)) return { ok: false, problem: 'malformed answer' };
    const before = (pre.value as unknown as Raw[]).slice(0, list.length).map(decodeAcc), after = (sim.accounts as unknown as Raw[]).map(decodeAcc);
    const key = Buffer.from(getAddressEncoder().encode(address(o.wallet)));
    const w0 = before[0], w1 = after[0];
    if (!w0 || !w1) return { ok: false, problem: 'wallet account missing' };
    if (w1.owner !== SYSTEM_PROGRAM || w1.data.length !== 0) return { ok: false, problem: 'wallet reassigned' };
    let sumBefore = w0.lamports, sumAfter = w1.lamports, outAfter: Tok | null = null, outBefore = 0n;
    for (let i = 1; i < list.length; i++) {
      const [b, a] = [before[i]!, after[i]!];
      const bt = b?.tok?.owner === o.wallet ? b.tok : null, at = a?.tok?.owner === o.wallet ? a.tok : null;
      if (!bt && !at) { // not a token account of the wallet, before or after: any other account that held the wallet's key must still hold it
        const problem = keyProblem(b, a, key);
        if (problem) return { ok: false, problem };
        continue;
      }
      // lamports parked in a token account are the wallet's only up to what it had, or (the new output account) up to its rent-exempt minimum
      sumBefore += bt ? b!.lamports : 0n;
      if (at) sumAfter += bt ? min(a!.lamports, b!.lamports) : list[i] === outAta && at.mint === o.mint ? min(a!.lamports, rentExempt(a!.data.length)) : 0n;
      if (a?.tok) { // still a token account: owner, delegate and close authority
        if (a.tok.owner !== o.wallet) return { ok: false, problem: 'token account re-owned' };
        if (a.tok.delegate !== null && a.tok.delegate !== (bt?.delegate ?? null)) return { ok: false, problem: 'delegate set on a token account' };
        if (a.tok.delegate !== null && a.tok.delegatedAmount > (bt?.delegatedAmount ?? 0n)) return { ok: false, problem: 'delegated amount grows' };
        if (a.tok.closeAuthority !== null && a.tok.closeAuthority !== (bt?.closeAuthority ?? null)) return { ok: false, problem: 'close authority set on a token account' };
      }
      if ((bt ?? at)!.mint !== WSOL && (at?.amount ?? 0n) < (bt?.amount ?? 0n)) return { ok: false, problem: 'wallet tokens fall' };
      if (list[i] === outAta) { outAfter = at; outBefore = bt?.amount ?? 0n; }
    }
    if (sumBefore - sumAfter > o.inLamports + (fee ?? NETWORK_FEE_LAMPORTS + o.priorityFee)) return { ok: false, problem: 'wallet SOL falls too much' };
    if (!outAfter || outAfter.mint !== o.mint) return { ok: false, problem: 'no tokens received' };
    if (outAfter.amount < outBefore + o.minOut) return { ok: false, problem: 'tokens received below the minimum' };
    return { ok: true, consumed };
  } catch (e) {
    return { ok: false, problem: `rpc failed: ${(e as { name?: string }).name ?? 'error'}` }; // the name only: the message may carry the RPC URL and its key
  }
}
