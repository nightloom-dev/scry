import { describe, expect, it, vi } from 'vitest';
import { keepSignatures } from './keep-signatures';
import { releasesOnError } from './sign-lock';
import { classifyWalletError } from './wallet-error';

describe('keepSignatures', () => {
  it('no error — signatures from capture', async () => {
    expect(await keepSignatures<string[]>(async (cap) => cap(['s1']))).toEqual(['s1']);
  });
  it('endSession failed after the wallet answered — signatures intact, error logged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await keepSignatures<string[]>(async (cap) => { cap(['s1', 's2']); throw Object.assign(new Error('x'), { code: 'Failed to end session' }); });
    expect(r).toEqual(['s1', 's2']);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
  it('error before signatures (timeout, decline) — rethrown', async () => {
    const err = { code: 'Timed out waiting for response' };
    await expect(keepSignatures(async () => { throw err; })).rejects.toBe(err);
  });
  it('error before markSent (startSession/authorize) — sent=false, classifier: error', async () => {
    const e = (await keepSignatures(async () => { throw { code: 'Timed out waiting for response' }; }).catch((x) => x)) as { sent?: boolean; code?: unknown };
    expect(e.sent).toBe(false);
    expect(classifyWalletError(e)).toBe('error');
    expect(classifyWalletError({ ...e, code: 'EUNSPECIFIED' })).toBe('error');
  });
  it('error after markSent — sent=true, status-unknown (even an unfamiliar code); -5 and decline unchanged', async () => {
    const fail = (code: unknown) => keepSignatures(async (_c, markSent) => { markSent(); throw { code }; }).catch((x) => x);
    expect(classifyWalletError(await fail('EUNSPECIFIED'))).toBe('status-unknown');
    expect(classifyWalletError(await fail('something else'))).toBe('status-unknown');
    expect(classifyWalletError(await fail(-5))).toBe('too-many');
    expect(classifyWalletError(await fail(-3))).toBe('declined');
  });
  const failWith = (make: () => unknown, sendFirst: boolean) =>
    keepSignatures(async (_c, markSent) => { if (sendFirst) markSent(); throw make(); }).catch((x) => x);
  it('frozen/sealed error after markSent: code preserved, classification correct', async () => {
    expect(classifyWalletError(await failWith(() => Object.freeze({ code: 'X' }), true))).toBe('status-unknown');
    expect(classifyWalletError(await failWith(() => Object.freeze({ code: -3 }), true))).toBe('declined');
    expect(classifyWalletError(await failWith(() => Object.seal({ code: -3 }), true))).toBe('declined');
    const e = await failWith(() => Object.freeze({ code: 'X' }), true);
    expect(e).toMatchObject({ message: 'X', code: 'X', sent: true });
  });
  it('a thrown string before markSent: sent=false, the lock is released', async () => {
    const e = (await failWith(() => 'boom', false)) as { sent?: boolean };
    expect(e.sent).toBe(false);
    expect(releasesOnError(e)).toBe(true);
  });
  it('without the tag (old path) — by code', () => {
    expect(classifyWalletError({ code: 'EUNSPECIFIED' })).toBe('status-unknown');
    expect(classifyWalletError({ code: 'x' })).toBe('error');
  });
});
