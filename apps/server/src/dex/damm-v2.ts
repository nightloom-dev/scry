import { DAMM_V2_PROGRAM_ID, WSOL_MINT } from '@scry/shared';
import { readUintLE, u64le } from '../trade/tx.js';
import { AccountRole, address, getAddressDecoder, getProgramDerivedAddress, type Address, type Instruction } from '@solana/kit';

// Meteora DAMM v2 (cp_amm 0.2.0). Layouts and account order are proven on LiteSVM against the real
// program (docs/spikes/S5.md); the program publishes no committed IDL we could generate them from.
export const DAMM_V2_PROGRAM = address(DAMM_V2_PROGRAM_ID);
export const POOL_AUTHORITY = address('HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC');
export const WSOL = address(WSOL_MINT);
const SWAP_DISC = [248, 198, 158, 145, 225, 117, 135, 200];
const POOL_DISC = [241, 154, 109, 4, 17, 177, 109, 188];

/** The pool account is missing or not a DAMM v2 pool this server can trade. */
export class PoolError extends Error {}

export type PoolState = {
  tokenAMint: Address; tokenBMint: Address; tokenAVault: Address; tokenBVault: Address;
  liquidity: bigint; sqrtPrice: bigint; sqrtMinPrice: bigint; sqrtMaxPrice: bigint;
  /** Base (cliff) fee numerator over 1e9; fee schedulers are ignored. */
  feeNumerator: bigint;
};

const Q64 = 1n << 64n;
const u = readUintLE;
const addr = getAddressDecoder();
const key = (d: Uint8Array, o: number) => addr.decode(d.subarray(o, o + 32));

/** Parses a DAMM v2 `Pool` account (offsets checked against a real pool dump). Throws on a foreign account. */
export function parsePool(data: Uint8Array): PoolState {
  if (data.length < 486 || POOL_DISC.some((b, i) => data[i] !== b)) throw new PoolError('not a DAMM v2 pool');
  return {
    feeNumerator: u(data, 8, 8),
    tokenAMint: key(data, 168), tokenBMint: key(data, 200), tokenAVault: key(data, 232), tokenBVault: key(data, 264),
    liquidity: u(data, 360, 16), sqrtMinPrice: u(data, 424, 16), sqrtMaxPrice: u(data, 440, 16), sqrtPrice: u(data, 456, 16),
  };
}

/** Price of token A in token B atoms, Q64.64 (sqrt_price squared). */
export const priceAInBQ64 = (p: PoolState): bigint => (p.sqrtPrice * p.sqrtPrice) / Q64;

/**
 * Constant-liquidity estimate of a swap, used only when simulation is unavailable. APPROXIMATION: stays inside
 * the pool's price range, ignores dynamic fee and fee schedulers (base fee only), floors like the program does.
 * Raw values: liquidity and sqrt prices are Q64.64 integers, so amount_b = L*dSqrt >> 128 and
 * amount_a = L*dSqrt / (s0*s1). Returns the output atoms for `amountIn` of side A (aToB) or B.
 */
export function estimateOut(p: PoolState, amountIn: bigint, aToB: boolean): bigint {
  const next = nextSqrtPrice(p, amountIn, aToB);
  if (next === null) return 0n;
  return aToB ? (p.liquidity * (p.sqrtPrice - next)) >> 128n : (p.liquidity * (next - p.sqrtPrice)) / (p.sqrtPrice * next);
}

/** The sqrt price after the swap, or null when the pool cannot take it: drained (no division by zero) or past its price range. */
function nextSqrtPrice(p: PoolState, amountIn: bigint, aToB: boolean): bigint | null {
  const dx = amountIn - (amountIn * p.feeNumerator) / 1_000_000_000n;
  const L = p.liquidity;
  const s = p.sqrtPrice;
  if (L === 0n || s === 0n) return null; // a rug removes the liquidity
  const next = aToB ? (L * s) / (L + dx * s) : s + (dx << 128n) / L;
  return (aToB ? next < p.sqrtMinPrice : next > p.sqrtMaxPrice) ? null : next;
}

/** The pool cannot take this amount at any price (drained, or the swap would leave its price range): not dust. */
export const cannotTake = (p: PoolState, amountIn: bigint, aToB: boolean): boolean => nextSqrtPrice(p, amountIn, aToB) === null;

export const eventAuthority = async () =>
  (await getProgramDerivedAddress({ programAddress: DAMM_V2_PROGRAM, seeds: [new TextEncoder().encode('__event_authority')] }))[0];


/** `swap` ExactIn: `payer` signs, owns both token accounts. Optional referral account is None (program id). */
export async function swapIx(a: {
  pool: Address; state: PoolState; payer: Address; inputAccount: Address; outputAccount: Address;
  tokenAProgram: Address; tokenBProgram: Address; amountIn: bigint; minOut: bigint;
}): Promise<Instruction> {
  const meta = (addr: Address, role: AccountRole) => ({ address: addr, role });
  const { WRITABLE: W, READONLY: R, READONLY_SIGNER: S } = AccountRole;
  return {
    programAddress: DAMM_V2_PROGRAM,
    accounts: [
      meta(POOL_AUTHORITY, R), meta(a.pool, W), meta(a.inputAccount, W), meta(a.outputAccount, W),
      meta(a.state.tokenAVault, W), meta(a.state.tokenBVault, W), meta(a.state.tokenAMint, R), meta(a.state.tokenBMint, R),
      meta(a.payer, S), meta(a.tokenAProgram, R), meta(a.tokenBProgram, R), meta(DAMM_V2_PROGRAM, R),
      meta(await eventAuthority(), R), meta(DAMM_V2_PROGRAM, R),
    ],
    data: new Uint8Array([...SWAP_DISC, ...u64le(a.amountIn), ...u64le(a.minOut)]),
  };
}
