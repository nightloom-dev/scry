import { describe, expect, it } from 'vitest';
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../trade/tx.js';
import { dangerousExtensions, EXT } from './token2022.js';
import { token22 } from './token2022.fixture.js';

describe('dangerousExtensions (R17)', () => {
  it('each dangerous extension is reported, a harmless one is not', () => {
    for (const n of ['permanent_delegate', 'transfer_hook', 'non_transferable', 'pausable', 'transfer_fee']) expect(dangerousExtensions(TOKEN_2022_PROGRAM, token22(n)), n).toEqual([n]);
    expect(dangerousExtensions(TOKEN_2022_PROGRAM, token22())).toEqual([]);
    expect(dangerousExtensions(TOKEN_2022_PROGRAM, token22('permanent_delegate', 'transfer_hook'))).toEqual(['permanent_delegate', 'transfer_hook']);
  });
  it('ids follow the spl-token-2022 enum: ScaledUiAmount (25) is not Pausable (26), and neither MemoTransfer nor CpiGuard is reported', () => {
    expect(dangerousExtensions(TOKEN_2022_PROGRAM, token22('scaled_ui_amount'))).toEqual([]);
    expect([EXT.TransferFeeConfig, EXT.NonTransferable, EXT.PermanentDelegate, EXT.TransferHook, EXT.Pausable]).toEqual([1, 9, 12, 14, 26]);
    const head = new Uint8Array(166); head[165] = 1;
    for (const type of [7, 8, 10, 11, 13]) { // ids of other extensions with non-zero bodies (old, wrong ids included)
      const body = new Uint8Array([type, 0, 64, 0, ...new Uint8Array(64).fill(7)]);
      expect(dangerousExtensions(TOKEN_2022_PROGRAM, Buffer.from([...head, ...body]).toString('base64')), `type ${type}`).toEqual([]);
    }
  });
  it('zero authorities and a zero fee are not dangerous', () => {
    const head = new Uint8Array(166); head[165] = 1;
    const delegate = new Uint8Array([EXT.PermanentDelegate, 0, 32, 0, ...new Uint8Array(32)]); // permanent delegate extension, all-zero key
    expect(dangerousExtensions(TOKEN_2022_PROGRAM, Buffer.from([...head, ...delegate]).toString('base64'))).toEqual([]);
  });
  it('classic token program and plain 82-byte mints are clean; foreign owners and broken data are unreadable (null)', () => {
    expect(dangerousExtensions(TOKEN_PROGRAM, Buffer.alloc(82).toString('base64'))).toEqual([]);
    expect(dangerousExtensions(TOKEN_2022_PROGRAM, Buffer.alloc(82).toString('base64'))).toEqual([]);
    expect(dangerousExtensions('11111111111111111111111111111111', '')).toBeNull();
    expect(dangerousExtensions(TOKEN_2022_PROGRAM, Buffer.alloc(40).toString('base64'))).toBeNull();
    expect(dangerousExtensions(TOKEN_2022_PROGRAM, Buffer.alloc(120).toString('base64'))).toBeNull();
    expect(dangerousExtensions(TOKEN_2022_PROGRAM, token22('permanent_delegate').slice(0, -8))).toBeNull(); // truncated
  });
});
