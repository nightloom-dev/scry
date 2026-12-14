import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PACKS_DIR, loadDrillPacks, packsDir, pickPack } from './packs.js';
import { REMOVAL_AT, writeTestPack } from './testpack.js';

describe('drill pack registry', () => {
  let root: string; let warns: { o: object; msg: string }[];
  const log = { warn: (o: object, msg: string) => warns.push({ o, msg }) };
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'drillpacks-')); warns = []; });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('a synthetic pack is refused without DRILL_ALLOW_SYNTHETIC and accepted with it', () => {
    writeTestPack(root, { slug: 'a', synthetic: true });
    expect(loadDrillPacks(root, { log })).toEqual([]);
    expect(warns).toHaveLength(1);
    expect(warns[0]!.o).toMatchObject({ pack: 'a', reason: 'synthetic pack refused' });
    expect(loadDrillPacks(root, { log, allowSynthetic: true }).map((p) => p.slug)).toEqual(['a']);
  });

  it('a sha256 mismatch is skipped with one warn and the other packs still load', () => {
    writeTestPack(root, { slug: 'bad', badSha: true });
    writeTestPack(root, { slug: 'good' });
    expect(loadDrillPacks(root, { log }).map((p) => p.slug)).toEqual(['good']);
    expect(warns).toHaveLength(1);
    expect(String((warns[0]!.o as { reason: string }).reason)).toContain('sha256 mismatch');
  });

  it('a weak pack is skipped (a 10% removal cannot reach S1 level 3), a 15% one is usable', () => {
    writeTestPack(root, { slug: 'weak', pct: 10 });
    writeTestPack(root, { slug: 'edge', pct: 15 });
    expect(loadDrillPacks(root, { log }).map((p) => p.slug)).toEqual(['edge']);
    expect(String((warns[0]!.o as { reason: string }).reason)).toContain('too weak');
  });

  it('pack fields come from the raw files; missing dex or candles-free packs are handled', () => {
    writeTestPack(root, { slug: 'x', pct: 42, name: 'Fake Coin', symbol: 'FAKE', dex: 'meteora-damm-v2' });
    writeTestPack(root, { slug: 'nodex', dex: null });
    const [p] = loadDrillPacks(root, { log });
    expect(p).toMatchObject({ slug: 'x', title: 'Fake Coin $FAKE LP drain', sourceSymbol: 'FAKE', dex: 'meteora-damm-v2', pct: 42, removalAt: REMOVAL_AT, incidentDate: new Date(REMOVAL_AT).toISOString() });
    expect(p!.candles.length).toBeGreaterThan(10);
    expect(warns.map((w) => (w.o as { pack: string }).pack)).toEqual(['nodex']);
  });

  it('a missing directory is a warn, not a crash; pickPack takes DRILL_PACK or the first by slug', () => {
    expect(loadDrillPacks(join(root, 'nope'), { log })).toEqual([]);
    expect(warns).toHaveLength(1);
    writeTestPack(root, { slug: 'b' }); writeTestPack(root, { slug: 'a' });
    const packs = loadDrillPacks(root, { log });
    expect(pickPack(packs)?.slug).toBe('a');
    expect(pickPack(packs, 'b')?.slug).toBe('b');
    expect(pickPack(packs, 'zzz')).toBeUndefined();
  });

  it('one unreadable entry (a dangling symlink) does not hide the other packs; a plain file is ignored', () => {
    writeTestPack(root, { slug: 'ok' });
    symlinkSync(join(root, 'nowhere'), join(root, 'dangling'));
    writeFileSync(join(root, '.gitkeep'), '');
    expect(loadDrillPacks(root, { log }).map((p) => p.slug)).toEqual(['ok']);
    expect(warns.map((w) => (w.o as { pack: string }).pack)).toEqual(['dangling']);
  });

  it('the default directory is <repo root>/drill-packs; a set relative value resolves against the working directory', () => {
    expect(DEFAULT_PACKS_DIR.endsWith('/drill-packs')).toBe(true);
    expect(packsDir(undefined)).toBe(DEFAULT_PACKS_DIR);
    expect(packsDir('x/y')).toBe(join(process.cwd(), 'x/y'));
  });

  it('every pack committed to <repo root>/drill-packs is real, unedited (sha256) and usable for the Rug Drill', () => {
    const packs = loadDrillPacks(DEFAULT_PACKS_DIR, { log }); // allowSynthetic off: what production loads
    expect(warns).toEqual([]);
    expect(packs.map((p) => p.slug)).toContain('ice-20261205');
    // 30%: the bar a recorded incident must reach to be worth a pack (SPEC 8.3, MIN_SHARE of `find`); production itself accepts less
    for (const p of packs) { expect(p.pct).toBeGreaterThanOrEqual(30); expect(p.candles.length).toBeGreaterThan(0); }
  });
});
