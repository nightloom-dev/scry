// replay: a pack through the server's detector engine (same code as the live path) and through the Rug Drill's pack reader.
import { SignalEngine } from '../../../apps/server/src/detector/engine.js';
import { loadPack, replayPack } from '../../../apps/server/src/detector/replay.js';
import { DRILL_MAX_PULL_PCT, DRILL_PULL_AT_MS } from '../../../apps/server/src/drill/config.js';
import { readOne } from '../../../apps/server/src/drill/packs.js';

const OBJ = 'mainnet:replay';
const iso = (t: number) => new Date(t).toISOString();

export type ReplayOut = {
  ok: boolean; error?: string; slug?: string; events?: number;
  fired?: { id: string; level: number; at: string; afterSec: number }[];
  alarm?: { level: number; at: string } | null; minPriceAt?: string | null; leadSec?: number | null;
  drill?: { usable: boolean; reason?: string; pulls: { offsetSec: number; pct: number; note: string }[]; recordedRemovals: { offsetSec: number; pct: number | null }[] };
};

export async function replay(dir: string): Promise<ReplayOut> {
  let pack: ReturnType<typeof loadPack>;
  try { pack = loadPack(dir); } catch (e) { return { ok: false, error: (e as Error).message }; }
  const eng = new SignalEngine();
  eng.track(OBJ, pack.meta);
  const rep = await replayPack(pack, OBJ, (ev) => eng.ingest(ev));
  const fired = rep.fired.map((f) => ({ id: f.id, level: f.level, at: iso(f.at), afterSec: f.afterMs / 1000 })).sort((a, b) => a.at.localeCompare(b.at));
  // the alarm is level 3; "reached" = the first time any signal got there
  const first3 = rep.fired.filter((f) => f.level === 3).sort((a, b) => a.at - b.at)[0];
  const top = rep.fired.reduce((m, f) => Math.max(m, f.level), 0);

  // Rug Drill view: the registry reader of the server (it also verifies the pack), the reason when it skips the pack
  let found: ReturnType<typeof readOne> | undefined, reason: string | undefined;
  try { found = readOne(dir, true); } catch (e) { reason = (e as Error).message; } // this directory only, never a sibling with the same slug
  const removals = pack.events.filter((e) => e.type === 'liquidity' && e.kind === 'remove');
  const t0 = removals[0]?.at ?? 0;
  const drill: NonNullable<ReplayOut['drill']> = {
    usable: !!found, reason: found ? undefined : (reason ?? 'not accepted by the drill pack reader'),
    pulls: found ? [{ offsetSec: DRILL_PULL_AT_MS / 1000, pct: Math.min(found.pct, DRILL_MAX_PULL_PCT), note: `main removal of the pack (${found.pct}% in the incident, ${iso(found.removalAt)}); the Rug Drill makes one pull` }] : [],
    recordedRemovals: removals.map((e) => ({ offsetSec: (e.at - t0) / 1000, pct: e.type === 'liquidity' && e.pct !== undefined ? Math.round(e.pct * 1000) / 10 : null })),
  };
  return {
    ok: !!first3, slug: pack.slug, events: rep.events, fired,
    alarm: top > 0 ? { level: top, at: iso(rep.fired.filter((f) => f.level === top).sort((a, b) => a.at - b.at)[0]!.at) } : null,
    minPriceAt: pack.minPriceAt === undefined ? null : iso(pack.minPriceAt),
    leadSec: rep.leadMs === undefined ? null : rep.leadMs / 1000,
    drill,
  };
}

export function formatReplay(r: ReplayOut): string {
  if (r.error) return `pack not loaded: ${r.error}`;
  const L = [`pack ${r.slug}: ${r.events} events`];
  for (const f of r.fired!) L.push(`  ${f.at}  ${f.id} level ${f.level}  (+${f.afterSec}s)`);
  if (!r.fired!.length) L.push('  no signal fired');
  L.push(r.alarm ? `alarm level reached: ${r.alarm.level} at ${r.alarm.at}` : 'alarm level reached: none');
  L.push(`price minimum: ${r.minPriceAt ?? 'n/a'}; lead of the first level-3 alarm before it: ${r.leadSec === null ? 'n/a' : `${r.leadSec}s`}`);
  const d = r.drill!;
  if (d.usable) { L.push('Rug Drill schedule:'); for (const p of d.pulls) L.push(`  +${p.offsetSec}s pull ${p.pct}% (${p.note})`); } else L.push(`Rug Drill: pack not usable: ${d.reason}`);
  L.push(`recorded removals (${d.recordedRemovals.length}): ${d.recordedRemovals.map((x) => `+${x.offsetSec}s ${x.pct === null ? '?' : x.pct}%`).join(', ') || 'none'}`);
  return L.join('\n');
}
