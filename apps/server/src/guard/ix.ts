import { readFileSync } from 'node:fs';
import { AccountRole, address, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress, type Address, type Instruction } from '@solana/kit';

import { readUintLE } from '../trade/tx.js';

// The committed Anchor IDL is the single source of instruction layouts: discriminators, account order,
// writable/signer flags and argument types are read from it, never hard-coded here.
type IdlType = string | { array: [IdlType, number] } | { vec: IdlType } | { option: IdlType } | { defined: { name: string } };
type IdlAccount = { name: string; writable?: boolean; signer?: boolean; optional?: boolean; address?: string };
type IdlIx = { name: string; discriminator: number[]; accounts: IdlAccount[]; args: { name: string; type: IdlType }[] };
export type Idl = {
  address: string;
  instructions: IdlIx[];
  accounts?: { name: string; discriminator: number[] }[];
  types?: { name: string; type: { kind: 'struct'; fields: { name: string; type: IdlType }[] } }[];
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
export type OnChainGuard = { owner: string; mint: string; pool: string; floorQ64: bigint; stageB: boolean; bTriggerBps: number; protectedAmount: bigint };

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
  if ('defined' in t) {
    const def = idl.types?.find((x) => x.name === t.defined.name);
    if (!def) throw new Error(`unknown idl type ${t.defined.name}`);
    const r: Record<string, unknown> = {};
    for (const f of def.type.fields) [r[f.name], o] = decodeValue(idl, f.type, d, o);
    return [r, o];
  }
  throw new Error('unsupported idl type in account');
}

/** Decodes a `Guard` account by its IDL type; null when the discriminator does not match (a foreign account). */
export function readGuard(idl: Idl, data: Uint8Array): OnChainGuard | null {
  const disc = idl.accounts?.find((a) => a.name === 'Guard')?.discriminator;
  if (!disc || data.length < disc.length || disc.some((b, i) => data[i] !== b)) return null;
  const [g] = decodeValue(idl, { defined: { name: 'Guard' } }, data, disc.length) as [Record<string, any>, number]; // eslint-disable-line @typescript-eslint/no-explicit-any
  return { owner: g.owner, mint: g.mint, pool: g.pool, floorQ64: g.floor_q64, stageB: g.stage_b_enabled, bTriggerBps: Number(g.b_trigger_bps), protectedAmount: g.protected_amount };
}
