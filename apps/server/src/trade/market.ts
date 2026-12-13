import type { Cluster } from '@scry/shared';
import { address, getBase64Encoder, type Address, type Instruction } from '@solana/kit';
import { estimateOut, parsePool, PoolError, priceAInBQ64, swapIx, WSOL, type PoolState } from '../dex/damm-v2.js';
import { timedRpc, type Rpc } from '../rpc/client.js';
import { ata, closeAccount, createAtaIdempotent, syncNative, transferSol, TOKEN_PROGRAM, unsignedV0, type Blockhash } from './tx.js';

export type PoolLookup = (cluster: Cluster, mint: string) => Promise<string | null>;

const b64 = getBase64Encoder();
export const bytesOf = (d: readonly [string, string]) => new Uint8Array(b64.encode(d[0]));
export const amountAt64 = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset).getBigUint64(64, true);

export type Market = {
  pool: Address; state: PoolState; mint: Address; tokenProgram: Address; decimals: number;
  /** The quote token (wSOL for buys) is token A of the pool. */
  quoteIsA: boolean; quoteMint: Address; quoteProgram: Address; quoteVault: Address; quoteReserve: bigint; userBalance: bigint;
};

/** One read of everything a quote needs: pool, base mint (token program and decimals), user balance, quote vault. */
export async function loadMarket(rpc: Rpc, pool: string, mint: string, wallet: string, o: { anyQuote?: boolean; timed?: <T>(call: { send(): Promise<T> }) => Promise<T> } = {}): Promise<Market> {
  const timed = o.timed ?? ((call: { send(): Promise<any> }) => call.send()); // eslint-disable-line @typescript-eslint/no-explicit-any
  const poolAddr = address(pool);
  const mintAddr = address(mint);
  const [poolAcc, mintAcc] = (await timed(rpc.getMultipleAccounts([poolAddr, mintAddr], { encoding: 'base64' }))).value;
  if (!poolAcc || !mintAcc) throw new PoolError('pool or mint account missing');
  const state = parsePool(bytesOf(poolAcc.data as unknown as [string, string]));
  const tokenProgram = mintAcc.owner as Address;
  // buys and Guards need a wSOL quote; a sale (anyQuote) pays out whatever the pool's other side is
  const quoteIsA = o.anyQuote ? state.tokenAMint !== mintAddr : state.tokenAMint === WSOL;
  if (!o.anyQuote && !quoteIsA && state.tokenBMint !== WSOL) throw new PoolError('pool has no wSOL side');
  if ((quoteIsA ? state.tokenBMint : state.tokenAMint) !== mintAddr) throw new PoolError('pool does not trade this mint');
  const userAta = await ata(address(wallet), mintAddr, tokenProgram);
  const quoteVault = quoteIsA ? state.tokenAVault : state.tokenBVault;
  const [vaultAcc, ataAcc] = (await timed(rpc.getMultipleAccounts([quoteVault, userAta], { encoding: 'base64' }))).value;
  if (!vaultAcc) throw new PoolError('quote vault missing');
  return {
    pool: poolAddr, state, mint: mintAddr, tokenProgram, quoteIsA, quoteVault,
    quoteMint: quoteIsA ? state.tokenAMint : state.tokenBMint, quoteProgram: vaultAcc.owner as Address,
    decimals: bytesOf(mintAcc.data as unknown as [string, string])[44]!,
    quoteReserve: amountAt64(bytesOf(vaultAcc.data as unknown as [string, string])),
    userBalance: ataAcc ? amountAt64(bytesOf(ataAcc.data as unknown as [string, string])) : 0n,
  };
}

/** wSOL in, token out: wrap, swap, unwrap. Also creates the token account (idempotent). */
export async function buyInstructions(m: Market, wallet: string, lamportsIn: bigint, minOut: bigint): Promise<Instruction[]> {
  const w = address(wallet);
  const wsolAta = await ata(w, WSOL, TOKEN_PROGRAM);
  const tokenAta = await ata(w, m.mint, m.tokenProgram);
  const [aProg, bProg] = m.quoteIsA ? [TOKEN_PROGRAM, m.tokenProgram] : [m.tokenProgram, TOKEN_PROGRAM];
  const [input, output] = [wsolAta, tokenAta];
  return [
    createAtaIdempotent(w, wsolAta, w, WSOL, TOKEN_PROGRAM),
    transferSol(w, wsolAta, lamportsIn),
    syncNative(wsolAta),
    createAtaIdempotent(w, tokenAta, w, m.mint, m.tokenProgram),
    await swapIx({ pool: m.pool, state: m.state, payer: w, inputAccount: input, outputAccount: output, tokenAProgram: aProg, tokenBProgram: bProg, amountIn: lamportsIn, minOut }),
    closeAccount(wsolAta, w, w),
  ];
}

/**
 * Token in, quote token out: swap into the owner's quote account. wSOL is unwrapped to SOL (the buy path in reverse),
 * any other quote token stays in the owner's ATA for it (created idempotently).
 */
export async function sellInstructions(m: Market, wallet: string, amountIn: bigint, minOut: bigint): Promise<Instruction[]> {
  const w = address(wallet);
  const tokenAta = await ata(w, m.mint, m.tokenProgram);
  const quoteAta = await ata(w, m.quoteMint, m.quoteProgram);
  const [aProg, bProg] = m.quoteIsA ? [m.quoteProgram, m.tokenProgram] : [m.tokenProgram, m.quoteProgram];
  return [
    createAtaIdempotent(w, quoteAta, w, m.quoteMint, m.quoteProgram),
    await swapIx({ pool: m.pool, state: m.state, payer: w, inputAccount: tokenAta, outputAccount: quoteAta, tokenAProgram: aProg, tokenBProgram: bProg, amountIn, minOut }),
    ...(m.quoteMint === WSOL ? [closeAccount(quoteAta, w, w)] : []),
  ];
}

/** Simulates an unsigned transaction (base64) with signature verification off and the blockhash replaced; the whole answer (context slot and value) with the post-state of `addrs`. `minContextSlot`: the node must have reached that slot. */
export const simulateRaw = (rpc: Rpc, tx: string, addrs: Address[], budgetMs?: number, minContextSlot?: bigint) => {
  const call = rpc.simulateTransaction(tx as never, {
    encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: addrs },
    ...(minContextSlot === undefined ? {} : { minContextSlot: minContextSlot as never }),
  });
  return budgetMs === undefined ? call.send() : timedRpc(call, budgetMs);
};
/** `simulateRaw`, the value only. */
export const simulateAccounts = async (rpc: Rpc, tx: string, addrs: Address[], budgetMs?: number) => (await simulateRaw(rpc, tx, addrs, budgetMs)).value;

export type QuoteOut = { out: bigint; impactPct: number; simulated: boolean };

/**
 * Output of the buy. Preferred: simulate the real transaction (no signature check, blockhash replaced) and read the
 * token account after it. Fallback (wallet cannot fund the swap, RPC refuses): constant-liquidity estimate from the
 * pool state, an APPROXIMATION (base fee only, no dynamic fee).
 */
export async function quoteBuy(rpc: Rpc, m: Market, wallet: string, lamportsIn: bigint, blockhash: Blockhash): Promise<QuoteOut> {
  const spot = Number(priceAInBQ64(m.state)) / 2 ** 64; // B atoms per A atom
  const spotOut = m.quoteIsA ? Number(lamportsIn) * spot : Number(lamportsIn) / spot;
  const impact = (out: bigint) => Math.max(0, (1 - Number(out) / spotOut) * 100);
  try {
    const tx = unsignedV0(address(wallet), blockhash, await buyInstructions(m, wallet, lamportsIn, 1n));
    const tokenAta = await ata(address(wallet), m.mint, m.tokenProgram);
    const sim = await simulateAccounts(rpc, tx, [tokenAta]);
    const data = sim.accounts?.[0]?.data;
    if (sim.err || !data) throw new Error('simulation failed');
    const out = amountAt64(bytesOf(data as unknown as [string, string])) - m.userBalance;
    if (out > 0n) return { out, impactPct: impact(out), simulated: true };
  } catch { /* fall through to the estimate */ }
  const out = estimateOut(m.state, lamportsIn, m.quoteIsA);
  return { out, impactPct: impact(out), simulated: false };
}

/** Floor in Q64.64 quote atoms per base atom, `pct` below the pool's spot price. */
export function floorQ64(m: Market, pct: number): bigint {
  const aInB = priceAInBQ64(m.state);
  const quotePerBase = m.quoteIsA ? (1n << 128n) / aInB : aInB; // base is B when wSOL is A
  return (quotePerBase * BigInt(10_000 - Math.round(pct * 100))) / 10_000n;
}
