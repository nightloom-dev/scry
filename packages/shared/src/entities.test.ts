import { describe, expect, it } from 'vitest';
import rawVectors from '../test-vectors/entities.json';
import { EntityInput } from './api/index';
import { extractEntities, isBase58Pubkey, ocrVariants, toEntityInputs } from './entities';

type Vector = { name: string; text: string; expect: Record<string, unknown>[] };
const vectors = rawVectors as Vector[];

// Vectors do not store positions: compare grammar fields only.
const strip = (e: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'start' && k !== 'end'));

describe('extractEntities: shared test vectors', () => {
  it('has at least 40 vectors, including negative ones', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(40);
    expect(vectors.filter((v) => v.expect.length === 0).length).toBeGreaterThanOrEqual(10);
  });

  it.each(vectors.map((v) => [v.name, v] as const))('%s', (_n, v) => {
    expect(extractEntities(v.text).map((e) => strip(e))).toEqual(v.expect);
  });
});

describe('ocrVariants', () => {
  const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

  it('a valid address and non-candidates yield nothing', () => {
    expect(ocrVariants(usdc)).toEqual([]);
    expect(ocrVariants('0OIl')).toEqual([]);
    expect(ocrVariants('O'.repeat(45))).toEqual([]);
  });

  it('restores the original address and returns only valid variants', () => {
    const v = ocrVariants(usdc.replace('1v', 'lv'));
    expect(v).toContain(usdc);
    expect(v.every(isBase58Pubkey)).toBe(true);
  });

  it('at most 64 variants and at most 3 substitutions', () => {
    const noisy = usdc.replaceAll('1', 'I');
    const v = ocrVariants(noisy);
    expect(v.length).toBeGreaterThan(0);
    expect(v.length).toBeLessThanOrEqual(64);
    for (const x of v) expect([...x].filter((c, i) => c !== noisy[i]).length).toBeLessThanOrEqual(3);
    expect(v).toContain(usdc);
  });

  it('4 or more confusable characters give []', () => {
    expect(ocrVariants(usdc.replace('EPjF', 'OPjF').replace('Dt', 'Dl').replaceAll('1', 'I'))).toEqual([]);
  });

  it('many confusable characters are handled quickly', () => {
    const t = performance.now();
    expect(ocrVariants('1' + 'I'.repeat(43))).toEqual([]);
    expect(performance.now() - t).toBeLessThan(50);
  });
});

describe('toEntityInputs', () => {
  it('every output passes the contract schema; the time is not sent', () => {
    const text =
      '$BONK EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDtlv 7xKX...gAsU https://pump.fun/coin/abc 12:30 5m';
    const out = toEntityInputs(extractEntities(text));
    expect(out.map((e) => e.kind)).toEqual(['ticker', 'address', 'truncated', 'link']);
    for (const e of out) EntityInput.parse(e);
    expect(out[1]).toMatchObject({ value: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', ocrVariants: expect.any(Array) });
  });
});
