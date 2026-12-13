// Jupiter Swap API v2 client for mainnet buys: GET /build (raw instructions, which we compile into the user's own transaction),
// and the check of the transaction before it is handed over. No SDK: plain fetch.
// Why /build and not /order: an /order transaction may need the JupiterZ market maker's signature (added in /execute) or be gasless;
// we never call /execute, the app signs and broadcasts itself. /build is the documented "self-managed" path (Metis router only).
import { AccountRole, address, getBase58Decoder, getBase64EncodedWireTransaction, getBase64Encoder, getCompiledTransactionMessageDecoder, getCompiledTransactionMessageEncoder, getTransactionDecoder, isTransactionWithinSizeLimit, type Address, type Instruction } from '@solana/kit';
import { z } from 'zod';
import { compileV0, readUintLE, SYSTEM_PROGRAM, type Blockhash } from './tx.js';

export const JUPITER_BASE = 'https://api.jup.ag/swap/v2';
export const JUPITER_TIMEOUT_MS = 4_000;
/** The only 400 body the documentation names for "no route": `{"error":"No routes found"}`. Matched, never logged or echoed. */
const NO_ROUTES = 'No routes found';
/**
 * Most we let Jupiter's priority fee cost the user, lamports (price x compute unit limit). The limit is the answer's own, else the
 * simulated one (see `finalize`), else (for the transaction we simulate) the network default; this bounds the worst case. 5_000_000 lamports = 0.005 SOL.
 */
export const MAX_PRIORITY_FEE_LAMPORTS = 5_000_000n;
const COMPUTE_BUDGET = address('ComputeBudget111111111111111111111111111111');
const CU_PER_INSTRUCTION = 200_000n; // network default limit per non-ComputeBudget instruction
const CU_MAX = 1_400_000n;
/** Headroom over the compute units a simulation used: the limit we set is consumed x 12 / 10 (the limit instruction itself also costs a few units). */
export const CU_MARGIN = { num: 12n, den: 10n };

/** `kind`: no_route (documented "No routes found"), upstream (everything else). The message holds a status or an error name only. */
export class JupiterError extends Error {
  constructor(readonly kind: 'no_route' | 'upstream', message: string) { super(message); this.name = 'JupiterError'; }
}

const Ix = z.object({
  programId: z.string(), data: z.string(),
  accounts: z.array(z.object({ pubkey: z.string(), isSigner: z.boolean(), isWritable: z.boolean() })),
});
// Only the fields we read; Jupiter sends more.
const Build = z.object({
  inputMint: z.string(), outputMint: z.string(), inAmount: z.string().regex(/^\d+$/), outAmount: z.string().regex(/^\d+$/),
  // documented: "Minimum output amount after slippage" (developers.jup.ag/docs/api-reference/swap/build.md)
  otherAmountThreshold: z.string().regex(/^\d+$/), slippageBps: z.number().int(),
  // decimal ratio ("0.001" = 0.1%); a plain decimal string that is finite. The documentation does not define a negative value for /build.
  priceImpactPct: z.string().regex(/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/).refine((x) => Number.isFinite(Number(x))),
  computeBudgetInstructions: z.array(Ix), setupInstructions: z.array(Ix), swapInstruction: Ix,
  cleanupInstruction: Ix.nullish(), otherInstructions: z.array(Ix), tipInstruction: Ix.nullish(),
  addressesByLookupTableAddress: z.record(z.string(), z.array(z.string())).nullish(),
  transactionVersion: z.number().optional(),
  blockhashWithMetadata: z.object({ blockhash: z.array(z.number().int().min(0).max(255)).length(32), lastValidBlockHeight: z.number().int() }),
});

export type Lookup = { table: string; entries: { index: number; address: string }[] };
export type JupiterSwap = { inputMint: string; outputMint: string; inAmount: string; outAmount: string; priceImpactPct: number;
  /** `otherAmountThreshold`: the least of the output mint the swap may pay out, atoms */ minOut: string;
  /** per lookup table of `transaction`: every index it loads and the address the answer claims there */ lookups: Lookup[];
  /** the wallet (fee payer) and every writable account of `transaction`, static keys and lookup-table addresses, no duplicates */ writable: string[];
  /** unsigned v0 transaction, base64, fee payer = taker: this is the one to simulate */ transaction: string;
  /** lamports of the answer's tip instruction when it is a plain System transfer (tag 2, u64 amount); 0 when there is none or it cannot be read */ tipLamports: bigint;
  /** priority fee of `transaction`, lamports (worst case, see priorityFeeLamports) */ priorityFee: bigint;
  /**
   * The transaction to hand over, given the compute units its simulation consumed: `transaction` plus one SetComputeUnitLimit
   * (consumed x CU_MARGIN, at most 1 400 000); unchanged if the answer set a limit itself. The limit does not change what the swap does.
   * Throws when the priority fee at the real limit is over the cap or the result is over the size limit.
   */
  finalize(consumed: bigint): string;
  /** priority fee, lamports, of the transaction `finalize(consumed)` hands over (worst case, as `priorityFee`) */
  finalPriorityFee(consumed: bigint): bigint };
export type JupiterFetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
export type JupiterClient = { build(p: { inputMint: string; outputMint: string; amount: bigint; taker: string; slippageBps: number }): Promise<JupiterSwap> };

const isLimit = (ix: Instruction) => ix.programAddress === COMPUTE_BUDGET && ix.data?.[0] === 2;
const ROLE = (a: { isSigner: boolean; isWritable: boolean }) =>
  a.isSigner ? (a.isWritable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER) : a.isWritable ? AccountRole.WRITABLE : AccountRole.READONLY;
const toIx = (i: z.infer<typeof Ix>): Instruction => ({
  programAddress: address(i.programId), data: new Uint8Array(getBase64Encoder().encode(i.data)),
  accounts: i.accounts.map((a) => ({ address: address(a.pubkey), role: ROLE(a) })),
});

/**
 * Worst-case priority fee in lamports from the ComputeBudget instructions of the answer (layouts: 1 RequestHeapFrame u32, 2 SetComputeUnitLimit u32,
 * 3 SetComputeUnitPrice u64 micro-lamports per unit, 4 SetLoadedAccountsDataSizeLimit u32; little-endian after a one-byte tag). Throws on a malformed one.
 */
/** A tip that is a System transfer (instruction 2, u32 tag then u64 lamports, 12 bytes, two accounts) is read; anything else is 0 (left out of the fee, never guessed). */
export function tipOf(i: z.infer<typeof Ix> | null | undefined): bigint {
  if (!i || i.programId !== SYSTEM_PROGRAM || i.accounts.length !== 2) return 0n;
  const d = new Uint8Array(getBase64Encoder().encode(i.data));
  return d.length === 12 && readUintLE(d, 0, 4) === 2n ? readUintLE(d, 4, 8) : 0n;
}

export function priorityFeeLamports(ixs: Instruction[]): bigint {
  const seen = new Set<number>();
  let price = 0n, limit: bigint | null = null;
  for (const ix of ixs) {
    if (ix.programAddress !== COMPUTE_BUDGET) continue;
    const d = ix.data ?? new Uint8Array();
    const tag = d[0]!;
    if (seen.has(tag) || (ix.accounts?.length ?? 0) > 0) throw new Error('malformed ComputeBudget instruction');
    seen.add(tag);
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    if (tag === 3 && d.length === 9) price = v.getBigUint64(1, true);
    else if (tag === 2 && d.length === 5) limit = BigInt(v.getUint32(1, true));
    else if (!((tag === 1 || tag === 4) && d.length === 5)) throw new Error('malformed ComputeBudget instruction');
  }
  const others = BigInt(ixs.filter((i) => i.programAddress !== COMPUTE_BUDGET).length);
  const cu = limit ?? (others * CU_PER_INSTRUCTION > CU_MAX ? CU_MAX : others * CU_PER_INSTRUCTION);
  return (price * (cu > CU_MAX ? CU_MAX : cu) + 999_999n) / 1_000_000n; // the network caps the limit at 1 400 000
}

/**
 * What the answer claims about a compiled transaction: the fee payer and every writable account (writable static keys, then the writable
 * entries of its lookup tables), and, per lookup table, every (index, address) the message loads through it, writable and read-only alike.
 * The table contents are the answer's claims: swapsim.ts checks them against the chain before `writable` is used.
 */
function claimsOf(compiled: ReturnType<typeof compileV0>, tables: Record<Address, Address[]>): { writable: string[]; lookups: Lookup[] } {
  const m = getCompiledTransactionMessageDecoder().decode(compiled.messageBytes);
  const { numSignerAccounts: sig, numReadonlySignerAccounts: roSig, numReadonlyNonSignerAccounts: roNon } = m.header;
  const keys = m.staticAccounts, out = keys.filter((_, i) => i < sig - roSig || (i >= sig && i < keys.length - roNon)) as string[];
  const lookups: Lookup[] = [];
  if (m.version === 0) {
    for (const l of m.addressTableLookups ?? []) {
      const at = (x: number) => ({ index: x, address: tables[l.lookupTableAddress]![x]! as string });
      lookups.push({ table: l.lookupTableAddress, entries: [...l.writableIndexes, ...l.readonlyIndexes].map(at) });
      for (const x of l.writableIndexes) out.push(at(x).address);
    }
  }
  return { writable: [...new Set(out)], lookups };
}

export function createJupiter(o: { apiKey: string; fetch?: JupiterFetch; timeoutMs?: number; base?: string }): JupiterClient {
  const f = o.fetch ?? (globalThis.fetch as unknown as JupiterFetch);
  return {
    async build(p) {
      const qs = new URLSearchParams({ inputMint: p.inputMint, outputMint: p.outputMint, amount: p.amount.toString(), taker: p.taker, slippageBps: String(p.slippageBps) });
      let res;
      try {
        res = await f(`${o.base ?? JUPITER_BASE}/build?${qs}`, { headers: { 'x-api-key': o.apiKey }, signal: AbortSignal.timeout(o.timeoutMs ?? JUPITER_TIMEOUT_MS) });
      } catch (e) {
        throw new JupiterError('upstream', `request failed: ${(e as Error).name}`); // name only: never the message, it may carry the URL
      }
      if (!res.ok) {
        let noRoute = false;
        if (res.status === 400) { try { noRoute = (await res.json() as { error?: unknown })?.error === NO_ROUTES; } catch { /* not JSON */ } }
        throw new JupiterError(noRoute ? 'no_route' : 'upstream', `jupiter answered ${res.status}`);
      }
      let r;
      try {
        const parsed = Build.safeParse(await res.json());
        if (!parsed.success) throw new Error('shape');
        r = parsed.data;
        if (r.transactionVersion !== undefined && r.transactionVersion !== 0) throw new Error('version');
        const bh = { blockhash: getBase58Decoder().decode(Uint8Array.from(r.blockhashWithMetadata.blockhash)), lastValidBlockHeight: BigInt(r.blockhashWithMetadata.lastValidBlockHeight) } as unknown as Blockhash;
        const ixs = [...r.computeBudgetInstructions, ...r.setupInstructions, r.swapInstruction, ...(r.cleanupInstruction ? [r.cleanupInstruction] : []), ...r.otherInstructions, ...(r.tipInstruction ? [r.tipInstruction] : [])].map(toIx);
        const tables = Object.fromEntries(Object.entries(r.addressesByLookupTableAddress ?? {}).map(([t, a]) => [t, a.map((x) => address(x))])) as Record<Address, Address[]>;
        if (priorityFeeLamports(ixs) > MAX_PRIORITY_FEE_LAMPORTS) throw new Error('priority fee over the cap');
        // the floor of the answer must be the requested slippage under outAmount (outAmount itself is anchored by the price check against the reference price)
        const out = BigInt(r.outAmount), floor = (out * BigInt(10_000 - p.slippageBps)) / 10_000n, min = BigInt(r.otherAmountThreshold);
        if (r.slippageBps !== p.slippageBps || min < floor || min > out) throw new Error('minimum out does not match the requested slippage');
        const assemble = (list: Instruction[]) => compileV0(address(p.taker), bh, list, tables);
        const compiled = assemble(ixs);
        if (!isTransactionWithinSizeLimit(compiled)) throw new Error('transaction over the size limit'); // 1232 bytes, signatures included
        const transaction = getBase64EncodedWireTransaction(compiled);
        /** The instruction list handed over: the answer's own, or with the SetComputeUnitLimit of the simulated usage in front. */
        const finalIxs = (consumed: bigint): Instruction[] => {
          if (ixs.some(isLimit)) return ixs;
          let units = (consumed * CU_MARGIN.num + CU_MARGIN.den - 1n) / CU_MARGIN.den;
          if (units > CU_MAX) units = CU_MAX;
          if (units < 1n) throw new Error('no compute units consumed');
          const data = new Uint8Array(5);
          data[0] = 2;
          new DataView(data.buffer).setUint32(1, Number(units), true);
          const all: Instruction[] = [{ programAddress: COMPUTE_BUDGET, data }, ...ixs];
          if (priorityFeeLamports(all) > MAX_PRIORITY_FEE_LAMPORTS) throw new Error('priority fee over the cap at the real limit');
          return all;
        };
        const finalize = (consumed: bigint) => {
          const all = finalIxs(consumed);
          if (all === ixs) return transaction;
          const t = assemble(all);
          if (!isTransactionWithinSizeLimit(t)) throw new Error('transaction over the size limit');
          return getBase64EncodedWireTransaction(t);
        };
        const finalPriorityFee = (consumed: bigint) => priorityFeeLamports(finalIxs(consumed));
        return {
          inputMint: r.inputMint, outputMint: r.outputMint, inAmount: r.inAmount, outAmount: r.outAmount, minOut: r.otherAmountThreshold,
          priceImpactPct: Math.abs(Number(r.priceImpactPct)) * 100, transaction, priorityFee: priorityFeeLamports(ixs), tipLamports: tipOf(r.tipInstruction), ...claimsOf(compiled, tables), finalize, finalPriorityFee,
        };
      } catch (e) {
        throw new JupiterError('upstream', `unusable answer: ${(e as Error).name}`);
      }
    },
  };
}

/**
 * Cheap structural check of an unsigned swap transaction before it goes to the user: decodes as a v0 message that is exactly the bytes
 * received (no trailing bytes), the fee payer (first account) is `wallet`, `wallet` is the only required signer, and no signature is
 * present. Returns the reason, or null if fine.
 * Not checked here: which programs it calls, where tokens and SOL go, the blockhash. What it does is checked by the simulation (trade/swapsim.ts).
 */
export function swapTxProblem(b64: string, wallet: string): string | null {
  try {
    const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(b64)));
    const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
    if (getCompiledTransactionMessageEncoder().encode(msg).length !== tx.messageBytes.length) return 'trailing bytes after the message';
    if (msg.version !== 0) return 'not a v0 transaction';
    if (msg.staticAccounts[0] !== wallet) return 'fee payer is not the wallet';
    if (msg.header.numSignerAccounts !== 1) return 'needs more than one signer';
    if (Object.values(tx.signatures).some((s) => s !== null && s.some((x) => x !== 0))) return 'already signed';
    return null;
  } catch { return 'transaction does not decode'; }
}
