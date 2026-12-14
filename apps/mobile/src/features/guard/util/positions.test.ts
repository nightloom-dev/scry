import type { Verdict } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { pickFixture, rpcTokenAccountsMock } from '../../../lib/api/fixtures';
import { MAX_VERDICTS, parseTokenAccounts, splitPositions } from './positions';

const acc = (mint: string, ui: string) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: ui } } } } } });
const res = (...value: unknown[]) => ({ value });
const v = (status: Verdict['status']) => ({ status, level: 'CLEAN' }) as Verdict;

describe('parseTokenAccounts', () => {
  it('merges SPL Token and Token-2022, drops zero balances and junk', () => {
    const out = parseTokenAccounts([res(acc('A', '1.5'), acc('Z', '0')), res(acc('B', '10'), {}, { account: {} })]);
    expect(out).toEqual([{ mint: 'B', amount: 10 }, { mint: 'A', amount: 1.5 }]);
  });
  it('sums accounts of one mint', () => {
    expect(parseTokenAccounts([res(acc('A', '1'), acc('A', '2'))])[0].amount).toBe(3);
  });
  it('JSON-RPC error and null are an error, not "no positions"', () => {
    expect(() => parseTokenAccounts([{ error: { code: -32005 } }])).toThrow();
    expect(() => parseTokenAccounts([null])).toThrow();
  });
  it('the list is not truncated: the limit applies only to verdict requests', () => {
    const many = Array.from({ length: MAX_VERDICTS + 5 }, (_, i) => acc(`M${i}`, String(i + 1)));
    expect(parseTokenAccounts([res(...many)])).toHaveLength(MAX_VERDICTS + 5);
  });
});

describe('splitPositions', () => {
  it('no verdict and UNKNOWN - spam', () => {
    const { rated, spam } = splitPositions([{ mint: 'A' }, { mint: 'B' }, { mint: 'C' }], { A: v('ORIGINAL'), B: v('UNKNOWN') });
    expect(rated.map((p) => p.mint)).toEqual(['A']);
    expect(spam.map((p) => p.mint)).toEqual(['B', 'C']);
  });
  it('mock: RPC -> parse -> fixture verdicts -> rated and spam', () => {
    const positions = parseTokenAccounts([rpcTokenAccountsMock.spl, rpcTokenAccountsMock.token2022]);
    const verdicts = Object.fromEntries(positions.map((p) => [p.mint, (pickFixture('xrayToken', { mint: p.mint }) as { verdict: Verdict }).verdict]));
    const { rated, spam } = splitPositions(positions, verdicts);
    expect(rated).toHaveLength(2);
    expect(spam.length).toBeGreaterThanOrEqual(1);
  });
});
