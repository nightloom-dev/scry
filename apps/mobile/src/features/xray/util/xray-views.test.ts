import { describe, expect, it } from 'vitest';
import ticker from '@scry/shared/fixtures/xrayTicker.json';
import danger from '@scry/shared/fixtures/xrayToken.danger.json';
import { ageOf, candidatesOf, originalFor, originalOf, premiumWarn, sortClones, sortRwaTokens } from './xray-views';

const c = (reserveUsd: number | null) => ({ reserveUsd }) as Parameters<typeof sortClones>[0][number];

describe('xray-views', () => {
  it('клоны по ликвидности, null в конце, вход не мутирует', () => {
    const src = [c(null), c(10), c(500)];
    expect(sortClones(src).map((x) => x.reserveUsd)).toEqual([500, 10, null]);
    expect(src[0]!.reserveUsd).toBeNull();
  });
  it('кандидаты: канонический первым, затем клоны по ликвидности', () => {
    const canonical = { address: 'A', reserveUsd: 1 } as Parameters<typeof candidatesOf>[0]['canonical'];
    expect(candidatesOf({ canonical, clones: [c(10), c(500)] as never }).map((x) => x.reserveUsd)).toEqual([1, 500, 10]);
    expect(candidatesOf({ canonical: null, clones: [c(3)] as never })).toHaveLength(1);
  });
  it('оригинал: канонический, при неоднозначности или без него — null', () => {
    const canonical = { address: 'A' } as Parameters<typeof originalOf>[0]['canonical'];
    expect(originalOf({ canonical, ambiguous: false })).toBe('A');
    expect(originalOf({ canonical, ambiguous: true })).toBeNull();
    expect(originalOf({ canonical: null, ambiguous: false })).toBeNull();
  });
  it('премия: предупреждение только при закрытой бирже и |>2%|', () => {
    expect(premiumWarn(2.5, true)).toBe(true);
    expect(premiumWarn(-3, true)).toBe(true);
    expect(premiumWarn(2, true)).toBe(false);
    expect(premiumWarn(5, false)).toBe(false);
    expect(premiumWarn(null, true)).toBe(false);
  });
  it('токены RWA по ликвидности', () => {
    const tk = [{ topPoolReserveUsd: null }, { topPoolReserveUsd: 5 }] as Parameters<typeof sortRwaTokens>[0];
    expect(sortRwaTokens(tk).map((x) => x.topPoolReserveUsd)).toEqual([5, null]);
  });
  it('возраст: единицы как ключи', () => {
    expect(ageOf(3)).toEqual({ key: 'time.h', n: 3 });
    expect(ageOf(2000)).toEqual({ key: 'time.d', n: 83 });
    expect(ageOf(null)).toBeNull();
  });
  it('клон из фикстуры -> оригинал из фикстуры тикера; сам оригинал -> null', () => {
    expect(danger.verdict.status).toBe('CLONE');
    const t = ticker as Parameters<typeof originalFor>[0];
    expect(originalFor(t, danger.token.mint)).toBe(ticker.canonical.address);
    expect(originalFor(t, ticker.canonical.address)).toBeNull();
    expect(originalFor({ ...t, ambiguous: true }, danger.token.mint)).toBeNull();
  });
});
