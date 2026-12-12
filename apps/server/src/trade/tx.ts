import {
  address, appendTransactionMessageInstructions, compileTransaction, createTransactionMessage, getAddressEncoder,
  getBase64EncodedWireTransaction, getProgramDerivedAddress, pipe, setTransactionMessageFeePayer,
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
export function compileV0(payer: Address, blockhash: Blockhash, instructions: Instruction[]) {
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  return compileTransaction(msg);
}

/** Unsigned v0 transaction, base64. */
export const unsignedV0 = (payer: Address, blockhash: Blockhash, instructions: Instruction[]): string =>
  getBase64EncodedWireTransaction(compileV0(payer, blockhash, instructions));
