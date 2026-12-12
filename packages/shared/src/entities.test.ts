import { describe, expect, it } from 'vitest';
import rawVectors from '../test-vectors/entities.json';
import { EntityInput } from './api/index';
import { extractEntities, isBase58Pubkey, ocrVariants, toEntityInputs } from './entities';

type Vector = { name: string; text: string; expect: Record<string, unknown>[] };
const vectors = rawVectors as Vector[];

// Вектор не хранит позиции: сравниваем только поля грамматики.
const strip = (e: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'start' && k !== 'end'));

describe('AC-5 extractEntities: общие тест-векторы', () => {
  it('векторов ≥40, есть негативные', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(40);
    expect(vectors.filter((v) => v.expect.length === 0).length).toBeGreaterThanOrEqual(10);
  });

  it.each(vectors.map((v) => [v.name, v] as const))('%s', (_n, v) => {
    expect(extractEntities(v.text).map((e) => strip(e))).toEqual(v.expect);
  });
});

describe('ocrVariants', () => {
  const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

  it('валидный адрес и не-кандидаты — пусто', () => {
    expect(ocrVariants(usdc)).toEqual([]);
    expect(ocrVariants('0OIl')).toEqual([]);
    expect(ocrVariants('O'.repeat(45))).toEqual([]);
  });

  it('восстанавливает исходный адрес и отдаёт только валидные варианты', () => {
    const v = ocrVariants(usdc.replace('1v', 'lv'));
    expect(v).toContain(usdc);
    expect(v.every(isBase58Pubkey)).toBe(true);
  });

  it('≤64 вариантов и ≤3 замены', () => {
    const noisy = usdc.replaceAll('1', 'I');
    const v = ocrVariants(noisy);
    expect(v.length).toBeGreaterThan(0);
    expect(v.length).toBeLessThanOrEqual(64);
    for (const x of v) expect([...x].filter((c, i) => c !== noisy[i]).length).toBeLessThanOrEqual(3);
    expect(v).toContain(usdc);
  });

  it('≥4 путаемых символов → []', () => {
    expect(ocrVariants(usdc.replace('EPjF', 'OPjF').replace('Dt', 'Dl').replaceAll('1', 'I'))).toEqual([]);
  });

  it('много путаемых символов отрабатывает быстро', () => {
    const t = performance.now();
    expect(ocrVariants('1' + 'I'.repeat(43))).toEqual([]);
    expect(performance.now() - t).toBeLessThan(50);
  });
});

describe('toEntityInputs', () => {
  it('все выходы проходят схему контракта; время не уходит', () => {
    const text =
      '$BONK EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDtlv 7xKX...gAsU https://pump.fun/coin/abc 12:30 5m';
    const out = toEntityInputs(extractEntities(text));
    expect(out.map((e) => e.kind)).toEqual(['ticker', 'address', 'truncated', 'link']);
    for (const e of out) EntityInput.parse(e);
    expect(out[1]).toMatchObject({ value: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', ocrVariants: expect.any(Array) });
  });
});
