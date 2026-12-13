// Drill pack registry (SPEC 8.3): every directory under DRILL_PACKS_DIR, read with the replay loader. A bad or unusable pack is
// logged once at warn and skipped. Everything the app shows about a pack comes from its raw files; nothing is typed by hand.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THRESHOLDS } from '../detector/detector.config.js';
import { loadPack } from '../detector/replay.js';

/** <repo root>/drill-packs: apps/server/src/drill is four levels below the root, in a checkout and in the image (/app). */
export const DEFAULT_PACKS_DIR = fileURLToPath(new URL('../../../../drill-packs', import.meta.url));
export const packsDir = (env: string | undefined): string => (env ? resolve(process.cwd(), env) : DEFAULT_PACKS_DIR);

export type DrillPack = {
  slug: string; title: string; incidentDate: string; sourceSymbol: string; dex: string;
  /** Time of the main liquidity removal (ms). */
  removalAt: number;
  /** Whole percent of the reserve the main removal took in the real incident (what the app shows; the worker pulls at most DRILL_MAX_PULL_PCT). */
  pct: number;
  candles: { at: number; usd: number }[];
};

type Log = { warn(o: object, msg: string): void };
const attrs = (doc: unknown): Record<string, unknown> => ((doc as { data?: { attributes?: Record<string, unknown> } })?.data?.attributes ?? {});
const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);

export function readOne(dir: string, allowSynthetic: boolean): DrillPack {
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { synthetic?: boolean; files: { endpoint: string; file: string }[] };
  if (manifest.synthetic === true && !allowSynthetic) throw new Error('synthetic pack refused');
  const pack = loadPack(dir); // verifies sha256 of every file
  const doc = (ep: string) => { const f = manifest.files.find((x) => x.endpoint === ep); return f ? JSON.parse(readFileSync(join(dir, f.file), 'utf8')) as unknown : undefined; };
  const removals = pack.events.filter((e): e is Extract<typeof e, { type: 'liquidity' }> => e.type === 'liquidity' && e.kind === 'remove' && e.pct !== undefined);
  const main = removals.reduce<(typeof removals)[number] | undefined>((b, e) => (!b || e.pct! > b.pct! ? e : b), undefined);
  if (!main) throw new Error('no liquidity removal with a known share');
  const pct = Math.min(100, Math.floor(main.pct! * 100 + 1e-9));
  // the drill authority is registered as an insider, so the insider threshold of S1 is what the pull must reach
  if (pct / 100 < THRESHOLDS.s1.insiderL3Drop) throw new Error(`removal of ${pct}% is too weak for S1 level 3`);
  const info = attrs(doc('tokens/info')), name = text(info.name), symbol = text(info.symbol);
  const pool = doc('pools') as { data?: { relationships?: { dex?: { data?: { id?: unknown } } } } } | undefined;
  const dex = text(pool?.data?.relationships?.dex?.data?.id);
  if (!name || !symbol || !dex) throw new Error('token name, symbol or dex missing in the raw files');
  const candles = pack.events.filter((e): e is Extract<typeof e, { type: 'price' }> => e.type === 'price').map((e) => ({ at: e.at, usd: e.usd }));
  return { slug: pack.slug, title: `${name} $${symbol} LP drain`, incidentDate: new Date(main.at).toISOString(), sourceSymbol: symbol, dex, removalAt: main.at, pct, candles };
}

/** Usable packs sorted by slug. Never throws: a broken directory is one warn line and is skipped. */
export function loadDrillPacks(dir: string, o: { allowSynthetic?: boolean; log: Log }): DrillPack[] {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { o.log.warn({ dir }, 'drill packs directory is not readable'); }
  const out: DrillPack[] = [];
  for (const n of names) {
    try {
      if (!statSync(join(dir, n)).isDirectory()) continue; // a file (.gitkeep) is not a pack; a dangling symlink throws and is skipped below
      out.push(readOne(join(dir, n), o.allowSynthetic === true));
    } catch (e) { o.log.warn({ pack: n, reason: (e as Error).message }, 'drill pack skipped'); }
  }
  return out.sort((a, b) => (a.slug < b.slug ? -1 : 1));
}

/** DRILL_PACK (slug) when set, else the first by slug. A slug that is not usable gives undefined (no drill). */
export const pickPack = (packs: DrillPack[], slug?: string): DrillPack | undefined => (slug ? packs.find((p) => p.slug === slug) : packs[0]);
