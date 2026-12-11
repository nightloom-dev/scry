// AC-5: общие тест-векторы entities.json → extractEntities (TS) → 100% совпадение;
// всё извлечённое проходит контракт EntityInput.
import { EntityInput, extractEntities, toEntityInputs } from '@scry/shared';
import vectors from '@scry/shared/test-vectors/entities.json';
import { describe, expect, it } from 'vitest';

type Vector = { name: string; text: string; expect: Record<string, unknown>[] };
const strip = (e: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'start' && k !== 'end'));

describe('AC-5 entities test vectors', () => {
  it.each((vectors as Vector[]).map((v) => [v.name, v] as const))('%s', (_n, v) => {
    const found = extractEntities(v.text);
    expect(found.map((e) => strip(e))).toEqual(v.expect);
    for (const input of toEntityInputs(found)) expect(EntityInput.safeParse(input).success).toBe(true);
  });
});
