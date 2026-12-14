import { describe, expect, it } from 'vitest';
import ticker from '@scry/shared/fixtures/xrayTicker.json';
import danger from '@scry/shared/fixtures/xrayToken.danger.json';
import { ageOf, candidatesOf, originalFor, originalOf, premiumWarn, rwaView, sortClones, sortRwaTokens, tokenSubtitle, tokenTitle } from './xray-views';

const c = (reserveUsd: number | null) => ({ reserveUsd }) as Parameters<typeof sortClones>[0][number];

describe('xray-views', () => {
  it('clones by liquidity, null last, input not mutated', () => {
    const src = [c(null), c(10), c(500)];
    expect(sortClones(src).map((x) => x.reserveUsd)).toEqual([500, 10, null]);
    expect(src[0]!.reserveUsd).toBeNull();
  });
  it('candidates: canonical first, then clones by liquidity', () => {
    const canonical = { address: 'A', reserveUsd: 1 } as Parameters<typeof candidatesOf>[0]['canonical'];
    expect(candidatesOf({ canonical, clones: [c(10), c(500)] as never }).map((x) => x.reserveUsd)).toEqual([1, 500, 10]);
    expect(candidatesOf({ canonical: null, clones: [c(3)] as never })).toHaveLength(1);
  });
  it('original: the canonical token; null if ambiguous or absent', () => {
    const canonical = { address: 'A' } as Parameters<typeof originalOf>[0]['canonical'];
    expect(originalOf({ canonical, ambiguous: false })).toBe('A');
    expect(originalOf({ canonical, ambiguous: true })).toBeNull();
    expect(originalOf({ canonical: null, ambiguous: false })).toBeNull();
  });
  it('premium: warns only when the exchange is closed and |premium| > 2%', () => {
    expect(premiumWarn(2.5, true)).toBe(true);
    expect(premiumWarn(-3, true)).toBe(true);
    expect(premiumWarn(2, true)).toBe(false);
    expect(premiumWarn(5, false)).toBe(false);
    expect(premiumWarn(null, true)).toBe(false);
  });
  it('RWA tokens by liquidity', () => {
    const tk = [{ topPoolReserveUsd: null }, { topPoolReserveUsd: 5 }] as Parameters<typeof sortRwaTokens>[0];
    expect(sortRwaTokens(tk).map((x) => x.topPoolReserveUsd)).toEqual([5, null]);
  });
  it('rwaView: no fields, no blocks; with fields: verdict, 24h, facts, "You" with symbols, Pin/Buy target', () => {
    const tokens = [{ mint: 'M1', symbol: 'AAx', topPoolReserveUsd: 1 }, { mint: 'M2', symbol: 'BBx', topPoolReserveUsd: 9 }] as Parameters<typeof sortRwaTokens>[0];
    const none = rwaView({ tokens, verdict: undefined, change24hPct: undefined, backing: undefined, redeemable: undefined, personal: undefined });
    expect(none).toMatchObject({ verdict: null, change24h: null, facts: [], holdings: null, target: { mint: 'M2', symbol: 'BBx' } });
    const hdr = { key: 'rwa.backing.custody', params: {} };
    const v = rwaView({ tokens, verdict: undefined, change24hPct: -1.5, backing: hdr, redeemable: null, personal: { holdings: [{ mint: 'M1', amount: 2, valueUsd: null }, { mint: 'Zz', amount: 1, valueUsd: 5 }] } });
    expect(v.change24h).toBe(-1.5);
    expect(v.facts.map((f) => f.key)).toEqual(['backing']);
    expect(v.holdings?.map((h) => h.symbol)).toEqual(['AAx', null]);
    expect(rwaView({ tokens: [], verdict: undefined, change24hPct: null, backing: null, redeemable: null, personal: { holdings: [] } })).toMatchObject({ holdings: [], target: null });
  });
  it('age: units as keys', () => {
    expect(ageOf(3)).toEqual({ key: 'time.h', n: 3 });
    expect(ageOf(2000)).toEqual({ key: 'time.d', n: 83 });
    expect(ageOf(null)).toBeNull();
  });
  it('fixture clone -> original from the ticker fixture; the original itself -> null', () => {
    expect(danger.verdict.status).toBe('CLONE');
    const t = ticker as Parameters<typeof originalFor>[0];
    expect(originalFor(t, danger.token.mint)).toBe(ticker.canonical.address);
    expect(originalFor(t, ticker.canonical.address)).toBeNull();
    expect(originalFor({ ...t, ambiguous: true }, danger.token.mint)).toBeNull();
  });
});

describe('tokenTitle / tokenSubtitle', () => {
  const mint = 'So11111111111111111111111111111111111111112';
  it('uses $SYMBOL when present', () => {
    expect(tokenTitle({ symbol: 'WIF', name: 'dogwifhat', mint })).toBe('$WIF');
    expect(tokenSubtitle({ symbol: 'WIF', name: 'dogwifhat', mint })).toMatch(/^dogwifhat · /);
  });
  it('falls back to the name, then the short mint, never a bare $', () => {
    expect(tokenTitle({ symbol: '', name: 'Mystery', mint })).toBe('Mystery');
    expect(tokenSubtitle({ symbol: '', name: 'Mystery', mint })).not.toContain('Mystery');
    const bare = tokenTitle({ symbol: '', name: '', mint });
    expect(bare).not.toMatch(/^\$/);
    expect(bare).toContain('…');
    expect(tokenSubtitle({ symbol: '', name: '', mint })).toBeNull();
  });
});
