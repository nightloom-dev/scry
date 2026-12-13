import { DAMM_V2_PROGRAM_ID, WSOL_MINT } from '@scry/shared';
import { createHash } from 'node:crypto';
import { readUintLE, u64le, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM } from '../trade/tx.js';
import { AccountRole, address, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress, type Address, type Instruction, type ReadonlyUint8Array } from '@solana/kit';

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

// ---- Pool creation and liquidity management (the drill authority's side; scry-0ow.67).
// Layouts follow the public cp_amm source at Release 0.2.0 and were checked on LiteSVM against the real binary
// (drill/chain-devnet.test.ts). Discriminators are sha256("global:<name>")[0..8].

const disc = (name: string) => [...createHash('sha256').update(`global:${name}`).digest().subarray(0, 8)];
const le = (x: bigint, n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = Number((x >> BigInt(8 * i)) & 0xffn); return b; };
const seed = new TextEncoder();
const key32 = (a: Address) => getAddressEncoder().encode(a);
const pda = async (seeds: ReadonlyUint8Array[]) => (await getProgramDerivedAddress({ programAddress: DAMM_V2_PROGRAM, seeds }))[0];

export const MIN_SQRT_PRICE = 4295048016n;
export const MAX_SQRT_PRICE = 79226673521066979257578248091n;
/** Byte offset of `unlocked_liquidity` (u128) in a `Position` account. */
const POSITION_UNLOCKED_AT = 152;

/** Pool of a customizable (config-less) DAMM v2 pool: seeds ["cpool", max(mintA, mintB), min(mintA, mintB)]. */
export const customizablePoolPda = (mintA: Address, mintB: Address) => {
  const [a, b] = [key32(mintA), key32(mintB)];
  const aBigger = a.findIndex((x, i) => x !== b[i]);
  const [hi, lo] = aBigger >= 0 && a[aBigger]! > b[aBigger]! ? [a, b] : [b, a];
  return pda([seed.encode('cpool'), hi, lo]);
};
export const poolVaultPda = (mint: Address, pool: Address) => pda([seed.encode('token_vault'), key32(mint), key32(pool)]);
export const positionPda = (nftMint: Address) => pda([seed.encode('position'), key32(nftMint)]);
export const positionNftAccountPda = (nftMint: Address) => pda([seed.encode('position_nft_account'), key32(nftMint)]);

/** `unlocked_liquidity` of a `Position` account (Q64.64 liquidity units, same as the pool's). */
export const parsePositionLiquidity = (data: Uint8Array): bigint => u(data, POSITION_UNLOCKED_AT, 16);

const isqrt = (n: bigint): bigint => {
  if (n < 2n) return n;
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
  for (;;) { const y = (x + n / x) >> 1n; if (y >= x) return x; x = y; }
};
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/**
 * Full-range pool holding at most `amountA` of token A and `amountB` of token B at the price amountB/amountA.
 * Mirrors the program: amount_b = ceil(L * (s - min) / 2^128), amount_a = ceil(L * (max - s) / (s * max)).
 * The liquidity is the largest that needs no more than either amount, so the creator never pays more than offered.
 */
export function initialPoolMath(amountA: bigint, amountB: bigint) {
  const s = isqrt((amountB << 128n) / amountA);
  const l = ((l1, l2) => (l1 < l2 ? l1 : l2))((amountB << 128n) / (s - MIN_SQRT_PRICE), (amountA * s * MAX_SQRT_PRICE) / (MAX_SQRT_PRICE - s));
  return {
    sqrtPrice: s, liquidity: l,
    amountA: ceilDiv(l * (MAX_SQRT_PRICE - s), s * MAX_SQRT_PRICE),
    amountB: ceilDiv(l * (s - MIN_SQRT_PRICE), 1n << 128n),
  };
}

const meta = (address: Address, role: AccountRole) => ({ address, role });
const { WRITABLE: W, READONLY: R, WRITABLE_SIGNER: WS, READONLY_SIGNER: S } = AccountRole;

/** Static base fee only (no scheduler, no dynamic fee): `feeNumerator` over 1e9, at least 100_000 (0.01%) and below 50%. */
const poolFeeParams = (feeNumerator: bigint) => {
  const base = new Uint8Array(27); // cliff u64, periods u16, frequency u64, reduction u64, mode u8 = 0 (time scheduler, linear)
  base.set(le(feeNumerator, 8));
  return [...base, 0, 0 /* compounding_fee_bps */, 0 /* padding */, 0 /* dynamic_fee: None */];
};

/**
 * `initialize_customizable_pool`: a permissionless pool without a config account and with chosen fees. The creator's
 * position is a plain NFT position: no lock instruction is part of it, so the liquidity stays withdrawable.
 * Full price range, activation by slot at the current slot, fees collected in both tokens, no alpha vault.
 * `creator` signs as payer and owns the position NFT; `nftMint` is a fresh keypair that must also sign.
 */
export async function createPoolIx(a: {
  creator: Address; nftMint: Address; mintA: Address; mintB: Address; programA: Address; programB: Address;
  payerA: Address; payerB: Address; liquidity: bigint; sqrtPrice: bigint; feeNumerator: bigint;
}): Promise<{ pool: Address; position: Address; ix: Instruction }> {
  const pool = await customizablePoolPda(a.mintA, a.mintB);
  const position = await positionPda(a.nftMint);
  const data = new Uint8Array([
    ...disc('initialize_customizable_pool'), ...poolFeeParams(a.feeNumerator),
    ...le(MIN_SQRT_PRICE, 16), ...le(MAX_SQRT_PRICE, 16), 0 /* has_alpha_vault */, ...le(a.liquidity, 16), ...le(a.sqrtPrice, 16),
    0 /* activation_type: slot */, 0 /* collect_fee_mode: both tokens */, 0 /* activation_point: None */,
  ]);
  return {
    pool, position,
    ix: {
      programAddress: DAMM_V2_PROGRAM,
      accounts: [
        meta(a.creator, R), meta(a.nftMint, WS), meta(await positionNftAccountPda(a.nftMint), W), meta(a.creator, WS), meta(POOL_AUTHORITY, R),
        meta(pool, W), meta(position, W), meta(a.mintA, R), meta(a.mintB, R),
        meta(await poolVaultPda(a.mintA, pool), W), meta(await poolVaultPda(a.mintB, pool), W), meta(a.payerA, W), meta(a.payerB, W),
        meta(a.programA, R), meta(a.programB, R), meta(TOKEN_2022_PROGRAM, R), meta(SYSTEM_PROGRAM, R),
        meta(await eventAuthority(), R), meta(DAMM_V2_PROGRAM, R),
      ],
      data,
    },
  };
}

type LiquidityCtx = { pool: Address; state: PoolState; nftMint: Address; owner: Address; accountA: Address; accountB: Address; programA: Address; programB: Address };

async function liquidityAccounts(c: LiquidityCtx) {
  return [
    meta(POOL_AUTHORITY, R), meta(c.pool, W), meta(await positionPda(c.nftMint), W), meta(c.accountA, W), meta(c.accountB, W),
    meta(c.state.tokenAVault, W), meta(c.state.tokenBVault, W), meta(c.state.tokenAMint, R), meta(c.state.tokenBMint, R),
    meta(await positionNftAccountPda(c.nftMint), R), meta(c.owner, S), meta(c.programA, R), meta(c.programB, R),
    meta(await eventAuthority(), R), meta(DAMM_V2_PROGRAM, R),
  ];
}

/** `remove_liquidity` of `liquidityDelta` (no slippage floor: the drill authority removes its own training pool). */
export async function removeLiquidityIx(c: LiquidityCtx, liquidityDelta: bigint): Promise<Instruction> {
  return { programAddress: DAMM_V2_PROGRAM, accounts: await liquidityAccounts(c), data: new Uint8Array([...disc('remove_liquidity'), ...le(liquidityDelta, 16), ...u64le(0n), ...u64le(0n)]) };
}

/** `remove_all_liquidity`: everything the position holds. */
export async function removeAllLiquidityIx(c: LiquidityCtx): Promise<Instruction> {
  return { programAddress: DAMM_V2_PROGRAM, accounts: await liquidityAccounts(c), data: new Uint8Array([...disc('remove_all_liquidity'), ...u64le(0n), ...u64le(0n)]) };
}

/** `claim_position_fee`: swap fees accrued to the position. A position with pending fees cannot be closed. */
export async function claimPositionFeeIx(c: LiquidityCtx): Promise<Instruction> {
  return { programAddress: DAMM_V2_PROGRAM, accounts: await liquidityAccounts(c), data: new Uint8Array(disc('claim_position_fee')) };
}

/** `close_position`: burns the position NFT, closes its account and mint, returns all rent to `owner`. The position must be empty. */
export async function closePositionIx(c: { pool: Address; nftMint: Address; owner: Address }): Promise<Instruction> {
  return {
    programAddress: DAMM_V2_PROGRAM,
    accounts: [
      meta(c.nftMint, W), meta(await positionNftAccountPda(c.nftMint), W), meta(c.pool, W), meta(await positionPda(c.nftMint), W), meta(POOL_AUTHORITY, R),
      meta(c.owner, W), meta(c.owner, S), meta(TOKEN_2022_PROGRAM, R), meta(await eventAuthority(), R), meta(DAMM_V2_PROGRAM, R),
    ],
    data: new Uint8Array(disc('close_position')),
  };
}
