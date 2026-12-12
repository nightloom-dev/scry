import type { Verdict } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { MAX_POSITIONS, parseTokenAccounts, splitPositions } from './positions';

const acc = (mint: string, ui: string, decimals = 6) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: ui, decimals } } } } } });
const res = (...value: unknown[]) => ({ result: { value } });
const v = (status: Verdict['status']) => ({ status, level: 'CLEAN' }) as Verdict;

describe('parseTokenAccounts', () => {
  it('объединяет SPL Token и Token-2022, отбрасывает нулевые и мусор', () => {
    const out = parseTokenAccounts([res(acc('A', '1.5'), acc('Z', '0')), res(acc('B', '10'), {}, { account: {} }), { error: 'x' }, null]);
    expect(out.map((p) => p.mint)).toEqual(['B', 'A']);
    expect(out[1]).toEqual({ mint: 'A', amount: 1.5, decimals: 6 });
  });
  it('суммирует аккаунты одного минта', () => {
    expect(parseTokenAccounts([res(acc('A', '1'), acc('A', '2'))])[0].amount).toBe(3);
  });
  it('лимит MAX_POSITIONS', () => {
    const many = Array.from({ length: MAX_POSITIONS + 5 }, (_, i) => acc(`M${i}`, String(i + 1)));
    const out = parseTokenAccounts([res(...many)]);
    expect(out).toHaveLength(MAX_POSITIONS);
    expect(out[0].mint).toBe(`M${MAX_POSITIONS + 4}`);
  });
});

describe('splitPositions', () => {
  it('нет вердикта и UNKNOWN — в спам', () => {
    const { rated, spam } = splitPositions([{ mint: 'A' }, { mint: 'B' }, { mint: 'C' }], { A: v('ORIGINAL'), B: v('UNKNOWN') });
    expect(rated.map((p) => p.mint)).toEqual(['A']);
    expect(spam.map((p) => p.mint)).toEqual(['B', 'C']);
  });
});
