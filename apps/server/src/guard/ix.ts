import { readFileSync } from 'node:fs';
import { AccountRole, address, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress, type Address, type Instruction } from '@solana/kit';

import { DAMM_V2_PROGRAM, eventAuthority, POOL_AUTHORITY, WSOL, type PoolState } from '../dex/damm-v2.js';
import { ata, readUintLE, u64le } from '../trade/tx.js';

// The committed Anchor IDL is the single source of instruction layouts: discriminators, account order,
// writable/signer flags and argument types are read from it, never hard-coded here.
type IdlType = string | { array: [IdlType, number] } | { vec: IdlType } | { option: IdlType } | { defined: { name: string } };
type IdlAccount = { name: string; writable?: boolean; signer?: boolean; optional?: boolean; address?: string };
type IdlIx = { name: string; discriminator: number[]; accounts: IdlAccount[]; args: { name: string; type: IdlType }[] };
export type Idl = {
  address: string;
  instructions: IdlIx[];
  accounts?: { name: string; discriminator: number[] }[];
  types?: { name: string; type: { kind: 'struct'; fields: { name: string; type: IdlType }[] } | { kind: 'enum'; variants: { name: string }[] } }[];
  events?: { name: string; discriminator: number[] }[];
};

export const loadIdl = (): Idl =>
  JSON.parse(readFileSync(new URL('../../../../programs/scry-guard/idl/scry_guard.json', import.meta.url), 'utf8')) as Idl;


const INT_SIZES: Record<string, number> = { u8: 1, u16: 2, u32: 4, u64: 8, u128: 16, i8: 1, i16: 2, i32: 4, i64: 8, i128: 16 };

function encode(idl: Idl, t: IdlType, v: unknown, out: number[]): void {
  if (v === undefined) throw new Error('missing instruction argument');
  if (typeof t === 'string') {
    if (t === 'bool') { out.push(v ? 1 : 0); return; }
    if (t === 'pubkey') { out.push(...getAddressEncoder().encode(v as Address)); return; }
    const n = INT_SIZES[t];
    if (n === undefined) throw new Error(`unsupported idl type ${t}`);
    const x = BigInt(v as bigint | number | string);
    const bits = BigInt(n * 8);
    const signed = t.startsWith('i');
    const [lo, hi] = signed ? [-(1n << (bits - 1n)), (1n << (bits - 1n)) - 1n] : [0n, (1n << bits) - 1n];
    if (x < lo || x > hi) throw new RangeError(`${t} out of range`);
    let w = x < 0n ? x + (1n << bits) : x; // two's complement only for signed types
    for (let i = 0; i < n; i++) { out.push(Number(w & 0xffn)); w >>= 8n; }
    return;
  }
  if ('array' in t) { (v as unknown[]).forEach((e) => encode(idl, t.array[0], e, out)); return; }
  if ('vec' in t) { encode(idl, 'u32', (v as unknown[]).length, out); (v as unknown[]).forEach((e) => encode(idl, t.vec, e, out)); return; }
  if ('option' in t) { out.push(v == null ? 0 : 1); if (v != null) encode(idl, t.option, v, out); return; }
  const def = idl.types?.find((d) => d.name === t.defined.name);
  if (!def) throw new Error(`unknown idl type ${t.defined.name}`);
  if (def.type.kind === 'enum') { // unit variants only, by name
    const i = def.type.variants.findIndex((x) => x.name === v);
    if (i < 0) throw new Error(`unknown variant ${String(v)} of ${t.defined.name}`);
    out.push(i);
    return;
  }
  for (const f of def.type.fields) encode(idl, f.type, (v as Record<string, unknown>)[f.name], out);
}

/** Builds an instruction by IDL name; accounts and args are supplied by name. Fixed-address accounts are filled in. */
export function buildIx(idl: Idl, programId: Address, name: string, accounts: Record<string, Address>, args: Record<string, unknown> = {}): Instruction {
  const ix = idl.instructions.find((i) => i.name === name);
  if (!ix) throw new Error(`idl has no instruction ${name}`);
  const data: number[] = [...ix.discriminator];
  for (const a of ix.args) encode(idl, a.type, args[a.name], data);
  return {
    programAddress: programId,
    accounts: ix.accounts.map((a) => {
      const addr = accounts[a.name] ?? a.address;
      if (!addr && a.optional) return { address: programId, role: AccountRole.READONLY }; // Anchor: an absent optional account is the program id
      if (!addr) throw new Error(`instruction ${name}: missing account ${a.name}`);
      const role = a.signer ? (a.writable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER) : a.writable ? AccountRole.WRITABLE : AccountRole.READONLY;
      return { address: address(addr), role };
    }),
    data: new Uint8Array(data),
  };
}

/** Program id: env override or the address baked into the IDL. */
export const guardProgramId = (idl: Idl, override?: string): Address => address(override ?? idl.address);

const enc = new TextEncoder();
const pda = async (programId: Address, seeds: (Uint8Array | Address)[]) =>
  (await getProgramDerivedAddress({ programAddress: programId, seeds: seeds.map((s) => (typeof s === 'string' ? getAddressEncoder().encode(s) : s)) }))[0];

export const configPda = (programId: Address) => pda(programId, [enc.encode('config')]);
export const guardPda = (programId: Address, owner: Address, mint: Address) => pda(programId, [enc.encode('guard'), owner, mint]);

// ---- Everything below supplies account lists and argument values by IDL name: the only place to touch when the program renames things.

export type GuardParams = { floorQ64: bigint; stageB: boolean; bTriggerBps: number; protectedAmount: bigint };
export type GuardCtx = { owner: Address; mint: Address; tokenAccount: Address; tokenProgram: Address };
const arms = (p: GuardParams) => ({ p: { floor_q64: p.floorQ64, stage_b_enabled: p.stageB, b_trigger_bps: p.bTriggerBps, protected_amount: p.protectedAmount } });

export async function armIx(idl: Idl, programId: Address, c: GuardCtx & { quoteMint: Address; pool: Address; quoteVault: Address }, p: GuardParams) {
  return buildIx(idl, programId, 'arm', {
    owner: c.owner, config: await configPda(programId), guard: await guardPda(programId, c.owner, c.mint), mint: c.mint, token_account: c.tokenAccount,
    quote_mint: c.quoteMint, pool: c.pool, quote_vault: c.quoteVault, token_program: c.tokenProgram,
  }, arms(p));
}

export async function updateIx(idl: Idl, programId: Address, c: GuardCtx, p: GuardParams) {
  return buildIx(idl, programId, 'update', {
    owner: c.owner, guard: await guardPda(programId, c.owner, c.mint), mint: c.mint, token_account: c.tokenAccount, token_program: c.tokenProgram,
  }, arms(p));
}

export async function cancelIx(idl: Idl, programId: Address, c: GuardCtx) {
  return buildIx(idl, programId, 'cancel', {
    owner: c.owner, guard: await guardPda(programId, c.owner, c.mint), token_account: c.tokenAccount, token_program: c.tokenProgram,
  });
}

/** The fields of the on-chain `Guard` account the server reads. */
export type OnChainGuard = {
  owner: string; mint: string; pool: string; floorQ64: bigint; stageB: boolean; bTriggerBps: number; protectedAmount: bigint;
  tokenAccount: string; quoteMint: string; dex: number; baseIsA: boolean;
};

const INT_READ = (t: string, d: Uint8Array, o: number): bigint => {
  const n = INT_SIZES[t]!;
  const x = readUintLE(d, o, n);
  return t.startsWith('i') && x >> BigInt(n * 8 - 1) ? x - (1n << BigInt(n * 8)) : x;
};

function decodeValue(idl: Idl, t: IdlType, d: Uint8Array, o: number): [unknown, number] {
  if (typeof t === 'string') {
    if (t === 'bool') return [d[o] === 1, o + 1];
    if (t === 'pubkey') return [getAddressDecoder().decode(d.subarray(o, o + 32)), o + 32];
    if (INT_SIZES[t] === undefined) throw new Error(`unsupported idl type ${t}`);
    return [INT_READ(t, d, o), o + INT_SIZES[t]!];
  }
  if ('array' in t) {
    const r: unknown[] = [];
    for (let i = 0; i < t.array[1]; i++) [r[i], o] = decodeValue(idl, t.array[0], d, o);
    return [r, o];
  }
  if ('defined' in t) {
    const def = idl.types?.find((x) => x.name === t.defined.name);
    if (!def || def.type.kind !== 'struct') throw new Error(`unknown idl struct ${t.defined.name}`);
    const r: Record<string, unknown> = {};
    for (const f of def.type.fields) [r[f.name], o] = decodeValue(idl, f.type, d, o);
    return [r, o];
  }
  throw new Error('unsupported idl type in account');
}

type Fields = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
/** Decodes an IDL account by its type name; null when the discriminator does not match (a foreign account). */
export function readAccount(idl: Idl, name: string, data: Uint8Array): Fields | null {
  const disc = idl.accounts?.find((a) => a.name === name)?.discriminator;
  if (!disc || data.length < disc.length || disc.some((b, i) => data[i] !== b)) return null;
  return decodeValue(idl, { defined: { name } }, data, disc.length)[0] as Fields;
}

export function readGuard(idl: Idl, data: Uint8Array): OnChainGuard | null {
  const g = readAccount(idl, 'Guard', data);
  if (!g) return null;
  return {
    owner: g.owner, mint: g.mint, pool: g.pool, floorQ64: g.floor_q64, stageB: g.stage_b_enabled, bTriggerBps: Number(g.b_trigger_bps), protectedAmount: g.protected_amount,
    tokenAccount: g.token_account, quoteMint: g.quote_mint, dex: Number(g.dex), baseIsA: g.base_is_a,
  };
}

/** The fields of the program `Config` account `execute` needs: the fee decides which optional accounts are passed. */
export type OnChainConfig = { paused: boolean; execFeeBps: number; treasury: string; keepers: string[] };
export function readConfig(idl: Idl, data: Uint8Array): OnChainConfig | null {
  const c = readAccount(idl, 'Config', data);
  return c ? { paused: c.paused, execFeeBps: Number(c.exec_fee_bps), treasury: c.treasury, keepers: c.keepers } : null;
}

/** `GuardExecuted` from the `Program data:` log lines of a confirmed transaction (the program's own event, not an estimate). */
export function readGuardExecuted(idl: Idl, logs: readonly string[]): { stage: number; amountIn: bigint; amountOut: bigint; fee: bigint } | null {
  const disc = idl.events?.find((e) => e.name === 'GuardExecuted')?.discriminator;
  if (!disc) return null;
  for (const l of logs) {
    if (!l.startsWith('Program data: ')) continue;
    const d = new Uint8Array(Buffer.from(l.slice(14), 'base64'));
    if (d.length < disc.length || disc.some((b, i) => d[i] !== b)) continue;
    const [e] = decodeValue(idl, { defined: { name: 'GuardExecuted' } }, d, disc.length) as [Fields, number];
    return { stage: Number(e.stage), amountIn: e.amount_in, amountOut: e.amount_out, fee: e.fee };
  }
  return null;
}

// ---- execute (keeper) ----

export const DEX_PUMPSWAP = 1;
export const DEX_DAMM_V2 = 2;
/** Measured `execute` maximum is ~186k CU (DAMM v2 USDC, PumpSwap; docs/modules/guard.md); the program notes ask for 300k explicitly. */
export const KEEPER_CU_LIMIT = 300_000;
/** Micro-lamports per CU: 300k CU * 100k = 0.00003 SOL at most; a flat figure until the SPEC 7.5 fee estimate is wired. */
export const KEEPER_PRIORITY_MICROLAMPORTS = 100_000n;
const COMPUTE_BUDGET = address('ComputeBudget111111111111111111111111111111');

export const computeBudgetIxs = (): Instruction[] => [
  { programAddress: COMPUTE_BUDGET, data: new Uint8Array([2, KEEPER_CU_LIMIT & 0xff, (KEEPER_CU_LIMIT >> 8) & 0xff, (KEEPER_CU_LIMIT >> 16) & 0xff, (KEEPER_CU_LIMIT >> 24) & 0xff]) }, // SetComputeUnitLimit (u32 LE)
  { programAddress: COMPUTE_BUDGET, data: new Uint8Array([3, ...u64le(KEEPER_PRIORITY_MICROLAMPORTS)]) }, // SetComputeUnitPrice
];

/**
 * Remaining accounts of PumpSwap `sell` that no rule derives from the pool or constants (docs/spikes/S5.md, guard.md):
 * #22 (a 208-byte fee-program account, derivation rule open) and #23 (its wSOL ATA). global_config and the fee recipient
 * could be read from chain state, but without #22 the list is incomplete, so the whole DEX stays unsupported.
 */
export const PUMPSWAP_UNDERIVABLE = ['fee_program_account_22', 'fee_program_account_22_wsol_ata_23'] as const;

export type ExecuteInput = {
  keeper: Address; guard: Address; g: OnChainGuard; pool: PoolState; stage: 'A' | 'B'; minOutB: bigint;
  baseProgram: Address; quoteProgram: Address; execFeeBps: number; treasury: Address;
};
export type ExecuteBuild = { ok: true; ix: Instruction } | { ok: false; reason: 'unsupported_dex'; missing: readonly string[] };

/** `execute` with all 20 IDL accounts in program order plus the DEX remaining accounts. DAMM v2 only; see PUMPSWAP_UNDERIVABLE. */
export async function executeIx(idl: Idl, programId: Address, i: ExecuteInput): Promise<ExecuteBuild> {
  if (i.g.dex === DEX_PUMPSWAP) return { ok: false, reason: 'unsupported_dex', missing: PUMPSWAP_UNDERIVABLE };
  if (i.g.dex !== DEX_DAMM_V2) return { ok: false, reason: 'unsupported_dex', missing: [`dex_${i.g.dex}`] };
  const owner = address(i.g.owner), mint = address(i.g.mint), quote = address(i.g.quoteMint);
  const native = quote === WSOL;
  const ix = buildIx(idl, programId, 'execute', {
    keeper: i.keeper, config: await configPda(programId), guard: i.guard, owner, mint, quote_mint: quote, token_account: address(i.g.tokenAccount),
    temp_in: await ata(i.guard, mint, i.baseProgram), temp_quote: await ata(i.guard, quote, i.quoteProgram), pool: address(i.g.pool),
    base_vault: i.g.baseIsA ? i.pool.tokenAVault : i.pool.tokenBVault, quote_vault: i.g.baseIsA ? i.pool.tokenBVault : i.pool.tokenAVault,
    base_program: i.baseProgram, quote_program: i.quoteProgram, dex_program: DAMM_V2_PROGRAM,
    ...(native ? {} : { owner_quote: await ata(owner, quote, i.quoteProgram) }),
    ...(i.execFeeBps > 0 ? { treasury_quote: await ata(i.treasury, quote, i.quoteProgram) } : {}),
    treasury: i.treasury,
  }, { stage: i.stage, min_out_b: i.minOutB });
  const { READONLY: R } = AccountRole;
  return { ok: true, ix: { ...ix, accounts: [...ix.accounts!, { address: POOL_AUTHORITY, role: R }, { address: await eventAuthority(), role: R }] } };
}
