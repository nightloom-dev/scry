import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { writeTestPack } from '../../../apps/server/src/drill/testpack.js';
import { main } from './cli.js';
import { formatReplay, replay } from './replay.js';

const crash = fileURLToPath(new URL('../../../apps/server/src/detector/fixtures/synthetic-crash', import.meta.url));
const tmp: string[] = [];
afterEach(() => { for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('replay', () => {
  it('synthetic crash pack: signals fire, exit 0, schedule printed', async () => {
    const lines: string[] = [];
    const code = await main(['replay', crash], { env: {}, out: (s) => lines.push(s), err: (s) => lines.push(s) });
    const text = lines.join('\n');
    expect(code).toBe(0);
    expect(text).toMatch(/S1 level 3/);
    expect(text).toMatch(/S5 level 3/);
    expect(text).toMatch(/Rug Drill: pack not usable: token name, symbol or dex missing/); // the synthetic pack has no token name or dex
    expect((await replay(crash)).leadSec).toBeGreaterThan(0);
  });

  it('a pack the Rug Drill accepts prints its schedule: one pull at +12 s with the recorded share', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dc-drill-')); tmp.push(root);
    const r = await replay(writeTestPack(root, { slug: 'usable', pct: 42 }));
    expect(r.drill).toMatchObject({ usable: true, pulls: [{ offsetSec: 12, pct: 42 }], recordedRemovals: [{ offsetSec: 0, pct: 42 }] });
    expect(formatReplay(r)).toMatch(/Rug Drill schedule:\n\s+\+12s pull 42%/);
  });

  it('a quiet pack: exit 1, and the drill reason is given', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dc-quiet-')); tmp.push(root);
    const dir = join(root, 'quiet');
    mkdirSync(dir);
    const rows = Array.from({ length: 60 }, (_, i) => [1_796_000_000 + i * 10, 1, 1, 1, 1, 1]);
    const text = JSON.stringify({ data: { attributes: { ohlcv_list: rows } } });
    writeFileSync(join(dir, 'ohlcv_second.json'), text);
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ slug: 'quiet', mint: 'ScrySynth1111111111111111111111111111111111', pool: 'ScrySynth1111111111111111111111111111111111', captured_at: '2026-12-01T12:15:00Z', files: [{ endpoint: 'ohlcv/second', file: 'ohlcv_second.json', sha256: createHash('sha256').update(text).digest('hex') }] }));
    const lines: string[] = [];
    expect(await main(['replay', dir, '--json'], { env: {}, out: (s) => lines.push(s), err: (s) => lines.push(s) })).toBe(1);
    const r = JSON.parse(lines.join('\n'));
    expect(r).toMatchObject({ ok: false, alarm: null, drill: { usable: false } });
    expect(r.drill.reason).toMatch(/liquidity removal/);
  });

  it('the drill check is about the given directory, not a sibling with the same slug', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dc-sib-')); tmp.push(root);
    const good = writeTestPack(join(root, 'a'), { slug: 'same' });
    const weak = writeTestPack(join(root, 'b'), { slug: 'same', pct: 5 }); // a 5% removal is too weak for the drill
    expect((await replay(good)).drill!.usable).toBe(true);
    const r = await replay(weak);
    expect(r.drill!.usable).toBe(false);
    expect(r.drill!.reason).toMatch(/too weak/);
  });

  it('a directory that is not a pack: exit 1', async () => {
    expect(await main(['replay', tmpdir()], { env: {}, out: () => {}, err: () => {} })).toBe(1);
  });
});
