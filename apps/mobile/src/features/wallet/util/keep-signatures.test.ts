import { describe, expect, it, vi } from 'vitest';
import { keepSignatures } from './keep-signatures';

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
});
