import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { THRESHOLDS } from './detector.config.js';
import { SignalEngine } from './engine.js';
import { loadPack, replayPack } from './replay.js';

const dir = (n: string) => fileURLToPath(new URL(`./fixtures/${n}`, import.meta.url));
const OBJ = 'mainnet:pool';
const T = THRESHOLDS as unknown as Record<string, Record<string, number>>;
const saved: [string, string, number][] = [];
const scale = (g: string, k: string, f: number) => { saved.push([g, k, T[g]![k]!]); T[g]![k] = T[g]![k]! * f; };
afterEach(() => { for (const [g, k, v] of saved.splice(0)) T[g]![k] = v; });

/** Highest level per signal when the pack goes through a fresh engine. */
async function levels(pack: string) {
  const p = loadPack(dir(pack));
  const e = new SignalEngine();
  e.track(OBJ, p.meta);
  const rep = await replayPack(p, OBJ, (ev) => e.ingest(ev));
  const top: Record<string, number> = {};
  for (const f of rep.fired) top[f.id] = Math.max(top[f.id] ?? 0, f.level);
  return { top, rep };
}

describe('replay thresholds (synthetic packs)', () => {
  it('the crash pack reaches L3 on S1, S3 and S5 and the report says when', async () => {
    const { top, rep } = await levels('synthetic-crash');
    expect(top).toMatchObject({ S1: 3, S3: 3, S5: 3 });
    expect(rep.fired.every((f) => f.afterMs >= 0)).toBe(true);
    expect(rep.leadMs).toBeGreaterThan(0);
  });
  it('S1 l3Drop: a 45% removal is L3 (the remover is an insider, so insiderL3Drop also gives L3); both doubled leave L2', async () => {
    expect((await levels('synthetic-crash')).top.S1).toBe(3);
    scale('s1', 'l3Drop', 2);
    expect((await levels('synthetic-crash')).top.S1).toBe(3);
    scale('s1', 'insiderL3Drop', 4);
    expect((await levels('synthetic-crash')).top.S1).toBe(2);
  });
  it('borderline pack: S1 12% L2, S5 -35% L3, S3 three insiders at 0.7% of supply L3', async () => {
    expect((await levels('synthetic-borderline')).top).toMatchObject({ S1: 2, S5: 3, S3: 3 });
  });
  it('S1 dropMin doubled: the 12% removal disappears', async () => {
    scale('s1', 'dropMin', 2);
    expect((await levels('synthetic-borderline')).top.S1).toBeUndefined();
  });
  it('S5 drop doubled: the -35% move disappears', async () => {
    scale('s5', 'drop', 2);
    expect((await levels('synthetic-borderline')).top.S5).toBeUndefined();
  });
  it('S3: doubling the per-insider share drops L3 to L2, doubling the supply share as well removes the signal', async () => {
    scale('s3', 'minInsiderSaleShare', 2);
    expect((await levels('synthetic-borderline')).top.S3).toBe(2);
    scale('s3', 'supplyShare', 2);
    expect((await levels('synthetic-borderline')).top.S3).toBeUndefined();
  });
});
