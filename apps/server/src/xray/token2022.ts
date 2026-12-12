// Token-2022 mint extensions that make a token dangerous (SPEC 5.5.3 R17), read straight from the account data.
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const MINT_LEN = 82;
const ACCOUNT_TYPE_AT = 165; // base account padded to the token-account size, then the account-type byte
const MINT_TYPE = 1;
// Extension type ids: the spl-token-2022 `ExtensionType` enum. Only the ones R17 reads are named; ScaledUiAmount (25) is listed
// so nobody mistakes it for Pausable.
export const EXT = {
  TransferFeeConfig: 1,
  NonTransferable: 9,
  PermanentDelegate: 12,
  TransferHook: 14,
  MetadataPointer: 18,
  ScaledUiAmount: 25,
  Pausable: 26,
} as const;
const zero = (b: Uint8Array) => b.every((x) => x === 0);

/** Dangerous extension names of the mint, [] for a clean one, null when the account is not a mint we can read. */
export function dangerousExtensions(owner: string, dataB64: string): string[] | null {
  if (owner === TOKEN_PROGRAM) return [];
  if (owner !== TOKEN_2022_PROGRAM) return null;
  const d = new Uint8Array(Buffer.from(dataB64, 'base64'));
  if (d.length < MINT_LEN) return null;
  if (d.length === MINT_LEN) return [];
  if (d.length <= ACCOUNT_TYPE_AT || d[ACCOUNT_TYPE_AT] !== MINT_TYPE) return null;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const out: string[] = [];
  for (let at = ACCOUNT_TYPE_AT + 1; at + 4 <= d.length;) {
    const type = v.getUint16(at, true);
    const len = v.getUint16(at + 2, true);
    const body = d.subarray(at + 4, at + 4 + len);
    if (body.length < len) return null; // truncated entry
    if (type === 0) break;
    if (type === EXT.NonTransferable) out.push('non_transferable');
    else if (type === EXT.Pausable) out.push('pausable');
    else if (type === EXT.PermanentDelegate && len >= 32 && !zero(body.subarray(0, 32))) out.push('permanent_delegate');
    else if (type === EXT.TransferHook && len >= 64 && !zero(body.subarray(32, 64))) out.push('transfer_hook');
    else if (type === EXT.TransferFeeConfig && len >= 108 && (v.getUint16(at + 4 + 88, true) > 0 || v.getUint16(at + 4 + 106, true) > 0)) out.push('transfer_fee');
    at += 4 + len;
  }
  return out;
}

/** Mint and freeze authority presence from the 82-byte base mint (COption tags at offsets 0 and 46; tag 1 = set); null when too short. */
export function mintAuthorities(dataB64: string): { mint: boolean; freeze: boolean } | null {
  const d = new Uint8Array(Buffer.from(dataB64, 'base64'));
  if (d.length < MINT_LEN) return null;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const tag = (at: number) => v.getUint32(at, true);
  const mint = tag(0), freeze = tag(46);
  return mint > 1 || freeze > 1 ? null : { mint: mint === 1, freeze: freeze === 1 };
}
