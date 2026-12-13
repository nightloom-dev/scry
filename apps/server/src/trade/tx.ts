import {
  address, appendTransactionMessageInstructions, compileTransaction, createTransactionMessage, getAddressEncoder,
  compressTransactionMessageUsingAddressLookupTables, getBase64EncodedWireTransaction, getProgramDerivedAddress, pipe, setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash, AccountRole, type Address, type Instruction,
} from '@solana/kit';

export const SYSTEM_PROGRAM = address('11111111111111111111111111111111');
export const TOKEN_PROGRAM = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const TOKEN_2022_PROGRAM = address('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
const ATA_PROGRAM = address('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');

export type Blockhash = Parameters<typeof setTransactionMessageLifetimeUsingBlockhash>[0];

const enc = getAddressEncoder();
/** Little-endian unsigned integer of `n` bytes at offset `o`. */
export const readUintLE = (d: Uint8Array, o: number, n: number): bigint => { let x = 0n; for (let i = n - 1; i >= 0; i--) x = (x << 8n) | BigInt(d[o + i]!); return x; };
export const u64le = (x: bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, x, true); return b; };

export const ata = async (owner: Address, mint: Address, tokenProgram: Address): Promise<Address> =>
  (await getProgramDerivedAddress({ programAddress: ATA_PROGRAM, seeds: [enc.encode(owner), enc.encode(tokenProgram), enc.encode(mint)] }))[0];

const { WRITABLE: W, READONLY: R, WRITABLE_SIGNER: WS } = AccountRole;

export const createAtaIdempotent = (payer: Address, account: Address, owner: Address, mint: Address, tokenProgram: Address): Instruction => ({
  programAddress: ATA_PROGRAM,
  accounts: [{ address: payer, role: WS }, { address: account, role: W }, { address: owner, role: R }, { address: mint, role: R },
    { address: SYSTEM_PROGRAM, role: R }, { address: tokenProgram, role: R }],
  data: new Uint8Array([1]),
});

export const transferSol = (from: Address, to: Address, lamports: bigint): Instruction => ({
  programAddress: SYSTEM_PROGRAM,
  accounts: [{ address: from, role: WS }, { address: to, role: W }],
  data: new Uint8Array([2, 0, 0, 0, ...u64le(lamports)]),
});

export const syncNative = (account: Address): Instruction =>
  ({ programAddress: TOKEN_PROGRAM, accounts: [{ address: account, role: W }], data: new Uint8Array([17]) });

export const closeAccount = (account: Address, dest: Address, owner: Address): Instruction => ({
  programAddress: TOKEN_PROGRAM,
  accounts: [{ address: account, role: W }, { address: dest, role: W }, { address: owner, role: AccountRole.READONLY_SIGNER }],
  data: new Uint8Array([9]),
});

/** Compiled v0 transaction, `payer` as the only signer slot owner (signatures stay empty). */
export function compileV0(payer: Address, blockhash: Blockhash, instructions: Instruction[], tables?: Record<Address, Address[]>) {
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
    (m) => (tables ? compressTransactionMessageUsingAddressLookupTables(m, tables) : m),
  );
  return compileTransaction(msg);
}

/** Unsigned v0 transaction, base64. */
export const unsignedV0 = (payer: Address, blockhash: Blockhash, instructions: Instruction[]): string =>
  getBase64EncodedWireTransaction(compileV0(payer, blockhash, instructions));

// ---- Classic SPL Token mint setup (drill training token, scry-0ow.67).

/** Rent-exempt minimum for `space` bytes (the cluster's fixed rent parameters: 3480 lamports per byte-year x 2 years, 128 bytes of overhead). */
export const rentExempt = (space: number): bigint => BigInt(space + 128) * 6960n;
export const MINT_SPACE = 82;

/** System `CreateAccount`: `account` (signs) is created with `space` bytes, owned by `owner`. */
export const createAccountIx = (payer: Address, account: Address, lamports: bigint, space: number, owner: Address): Instruction => ({
  programAddress: SYSTEM_PROGRAM,
  accounts: [{ address: payer, role: WS }, { address: account, role: WS }],
  data: new Uint8Array([0, 0, 0, 0, ...u64le(lamports), ...u64le(BigInt(space)), ...enc.encode(owner)]),
});

/** Token `InitializeMint2` without a freeze authority. */
export const initializeMint2 = (mint: Address, decimals: number, authority: Address): Instruction => ({
  programAddress: TOKEN_PROGRAM, accounts: [{ address: mint, role: W }], data: new Uint8Array([20, decimals, ...enc.encode(authority), 0]),
});

export const mintTo = (mint: Address, dest: Address, authority: Address, amount: bigint): Instruction => ({
  programAddress: TOKEN_PROGRAM,
  accounts: [{ address: mint, role: W }, { address: dest, role: W }, { address: authority, role: AccountRole.READONLY_SIGNER }],
  data: new Uint8Array([7, ...u64le(amount)]),
});

export const burn = (account: Address, mint: Address, authority: Address, amount: bigint): Instruction => ({
  programAddress: TOKEN_PROGRAM,
  accounts: [{ address: account, role: W }, { address: mint, role: W }, { address: authority, role: AccountRole.READONLY_SIGNER }],
  data: new Uint8Array([8, ...u64le(amount)]),
});
