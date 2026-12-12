// Builds Token-2022 mint account data for tests (base mint + padding + account type + TLV extensions).
import { EXT } from './token2022.js';

export const ADDR22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

function tlv(type: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + body.length);
  new DataView(out.buffer).setUint16(0, type, true);
  new DataView(out.buffer).setUint16(2, body.length, true);
  out.set(body, 4);
  return out;
}
const nonzero = (n: number) => new Uint8Array(n).fill(7);
export const EXTENSIONS: Record<string, Uint8Array> = {
  permanent_delegate: tlv(EXT.PermanentDelegate, nonzero(32)),
  transfer_hook: tlv(EXT.TransferHook, new Uint8Array([...new Uint8Array(32), ...nonzero(32)])),
  non_transferable: tlv(EXT.NonTransferable, new Uint8Array(0)),
  pausable: tlv(EXT.Pausable, new Uint8Array(33)),
  transfer_fee: (() => { const b = new Uint8Array(108); new DataView(b.buffer).setUint16(106, 250, true); return tlv(EXT.TransferFeeConfig, b); })(),
  harmless_metadata_pointer: tlv(EXT.MetadataPointer, new Uint8Array(64)),
  scaled_ui_amount: tlv(EXT.ScaledUiAmount, new Uint8Array(56)),
};

/** Base64 account data of a Token-2022 mint with the named extensions (none = a clean mint with a harmless extension). */
export function token22(...names: string[]): string {
  const ext = (names.length ? names : ['harmless_metadata_pointer']).map((n) => EXTENSIONS[n]!);
  const head = new Uint8Array(166);
  head[165] = 1;
  return Buffer.from([...head, ...ext.flatMap((e) => [...e])]).toString('base64');
}

/** Base64 82-byte classic mint with the given authorities set (COption tags at offsets 0 and 46). */
export function authMint(mint: boolean, freeze: boolean): string {
  const d = Buffer.alloc(82);
  if (mint) d.writeUInt32LE(1, 0);
  if (freeze) d.writeUInt32LE(1, 46);
  return d.toString('base64');
}
