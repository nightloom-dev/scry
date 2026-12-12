import { describe, expect, it, vi } from 'vitest';
import { keepSignatures } from './keep-signatures';
import { classifyWalletError } from './wallet-error';

describe('keepSignatures', () => {
  it('без ошибки — подписи из capture', async () => {
    expect(await keepSignatures<string[]>(async (cap) => cap(['s1']))).toEqual(['s1']);
  });
  it('endSession упал после ответа кошелька — подписи целы, ошибка в лог', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await keepSignatures<string[]>(async (cap) => { cap(['s1', 's2']); throw Object.assign(new Error('x'), { code: 'Failed to end session' }); });
    expect(r).toEqual(['s1', 's2']);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
  it('ошибка до подписей (таймаут, отказ) — пробрасывается', async () => {
    const err = { code: 'Timed out waiting for response' };
    await expect(keepSignatures(async () => { throw err; })).rejects.toBe(err);
  });
  it('ошибка до markSent (startSession/authorize) — sent=false, классификатор: error', async () => {
    const e = (await keepSignatures(async () => { throw { code: 'Timed out waiting for response' }; }).catch((x) => x)) as { sent?: boolean; code?: unknown };
    expect(e.sent).toBe(false);
    expect(classifyWalletError(e)).toBe('error');
    expect(classifyWalletError({ ...e, code: 'EUNSPECIFIED' })).toBe('error');
  });
  it('ошибка после markSent — sent=true, status-unknown (даже незнакомый код); -5 и отказ не меняются', async () => {
    const fail = (code: unknown) => keepSignatures(async (_c, markSent) => { markSent(); throw { code }; }).catch((x) => x);
    expect(classifyWalletError(await fail('EUNSPECIFIED'))).toBe('status-unknown');
    expect(classifyWalletError(await fail('something else'))).toBe('status-unknown');
    expect(classifyWalletError(await fail(-5))).toBe('too-many');
    expect(classifyWalletError(await fail(-3))).toBe('declined');
  });
  it('без метки (старый путь) — по кодам', () => {
    expect(classifyWalletError({ code: 'EUNSPECIFIED' })).toBe('status-unknown');
    expect(classifyWalletError({ code: 'x' })).toBe('error');
  });
});
