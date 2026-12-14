// GET /v1/drill/:id and the start answer: computed on read from the drill row plus what the detector and the keeper wrote.
import { DrillResponse } from '@scry/shared';
import { and, asc, eq, gte } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { drills, executions, incidents, watches } from '../db/schema.js';
import { DRILL_FAIL_AFTER_MS, DRILL_PULL_AT_MS, DRILL_SAVED_HORIZON_MS, DRILL_SPEED } from './config.js';
import type { DrillPack } from './packs.js';

export type DrillRow = typeof drills.$inferSelect;
/** Rows the contract may show: set up (a mint exists) and not waiting for the worker. */
export const visible = (r: DrillRow): boolean => r.drillMint !== null && ['ready', 'running', 'failed'].includes(r.status);

/** Offset of the real pull from the start: the moment the worker claimed it when known, else the schedule's 12 s. */
export const pullOffsetMs = (r: DrillRow): number => {
  const at = (r.result as { pulledAt?: string } | null)?.pulledAt;
  return r.startedAt && at ? Date.parse(at) - r.startedAt.getTime() : DRILL_PULL_AT_MS;
};

/** Price of the last candle at or before `at`; nothing before the first candle or beyond the last one (no price is made up). */
const priceAt = (p: DrillPack, at: number): number | undefined => {
  if (!p.candles.length || at > p.candles[p.candles.length - 1]!.at) return undefined;
  let hit: number | undefined;
  for (const c of p.candles) { if (c.at <= at) hit = c.usd; else break; } // candles are sorted by time
  return hit;
};

/** 100 x (1 - price 5 min after the trigger / price at the trigger), clamped 0..100, two decimals. */
export function savedPer100(p: DrillPack, triggerPackMs: number): number | null {
  const p0 = priceAt(p, triggerPackMs), p1 = priceAt(p, triggerPackMs + DRILL_SAVED_HORIZON_MS);
  if (p0 === undefined || p1 === undefined || !(p0 > 0)) return null;
  return Math.round(Math.min(100, Math.max(0, 100 * (1 - p1 / p0))) * 100) / 100;
}

/** milliseconds as seconds with one decimal */
const sec = (ms: number): number => Math.round(ms / 100) / 10;

export async function drillView(db: PostgresJsDatabase, r: DrillRow, p: DrillPack | undefined, now: Date): Promise<DrillResponse> {
  const timeline: DrillResponse['timeline'] = [
    { t: 0, kind: 'start', text: { key: 'drill.start', params: {} } },
    { t: sec(pullOffsetMs(r)), kind: 'lp_removed', text: { key: 'drill.lp_removed', params: { pct: p?.pct ?? 0 } } },
  ];
  const out = { id: r.id, startedAt: r.startedAt?.toISOString() ?? null, timeline, incidentId: null as string | null, executionTx: null as string | null, savedPer100Usd: null as number | null };
  if (!r.startedAt) return DrillResponse.parse({ ...out, status: r.status === 'failed' ? 'failed' : 'ready' });
  const [hit] = await db.select({ id: incidents.id, startedAt: incidents.startedAt, tx: executions.signature, xs: executions.status, ms: executions.latencyMs })
    .from(incidents).innerJoin(watches, eq(watches.id, incidents.watchId))
    .leftJoin(executions, eq(executions.id, incidents.executionId))
    .where(and(eq(watches.wallet, r.wallet), eq(watches.mint, r.drillMint!), eq(watches.cluster, 'devnet'), gte(incidents.startedAt, r.startedAt)))
    .orderBy(asc(incidents.startedAt)).limit(1);
  if (hit) {
    out.incidentId = hit.id;
    // real time: when the detector opened the incident, and how long after the real pull that was
    const at = hit.startedAt.getTime() - r.startedAt.getTime();
    timeline.push({ t: sec(at), kind: 'detected', text: { key: 'drill.detected', params: { sec: sec(Math.max(0, at - pullOffsetMs(r))) } } });
    // the keeper's decision-to-confirmation latency: the same number as the alert's "executed in N s"
    if (hit.tx && hit.xs === 'confirmed' && hit.ms !== null) timeline.push({ t: sec(at + hit.ms), kind: 'executed', text: { key: 'drill.executed', params: { sec: sec(hit.ms) } } });
  }
  // a confirmed execution is the truth, whatever the row says (a pull that timed out may still have landed)
  if (hit?.tx && hit.xs === 'confirmed') {
    out.executionTx = hit.tx;
    // the history before the removal is replayed fast, the detection latency is real time: trigger = removal + (incident - real pull moment)
    out.savedPer100Usd = p ? savedPer100(p, p.removalAt + (hit.startedAt.getTime() - (r.startedAt.getTime() + pullOffsetMs(r)))) : null;
    return DrillResponse.parse({ ...out, status: 'executed' });
  }
  if (r.status === 'failed' || now.getTime() - r.startedAt.getTime() >= DRILL_FAIL_AFTER_MS) return DrillResponse.parse({ ...out, status: 'failed' });
  return DrillResponse.parse({ ...out, status: hit ? 'triggered' : 'running' });
}

const CHART_BEFORE_MS = 5 * 60_000, CHART_AFTER_MS = 60 * 60_000, CHART_MAX = 300;

/**
 * Chart of a drill incident: the pack's candles replayed on the drill's own clock (the removal at start + 12 s, 20 times faster),
 * kept to the usual window around the incident and thinned to at most 300 points. [] when the incident, its drill or its pack is gone.
 */
export const createDrillChart = (db: PostgresJsDatabase, packs: DrillPack[]) => async (incidentId: string): Promise<[number, number][]> => {
  const [r] = await db.select({ at: incidents.startedAt, d: drills }).from(incidents).innerJoin(watches, eq(watches.id, incidents.watchId))
    .innerJoin(drills, and(eq(drills.wallet, watches.wallet), eq(drills.drillMint, watches.mint))).where(eq(incidents.id, incidentId)).limit(1);
  const pack = packs.find((p) => p.slug === r?.d.packSlug);
  if (!r || !pack || !r.d.startedAt) return [];
  // before the removal the pack runs DRILL_SPEED times faster, after it in real time (the same rule as the saved estimate)
  const pulled = r.d.startedAt.getTime() + pullOffsetMs(r.d);
  const wall = (packMs: number) => (packMs <= pack.removalAt ? pulled - (pack.removalAt - packMs) / DRILL_SPEED : pulled + (packMs - pack.removalAt));
  const pts = pack.candles.map((c) => [Math.round(wall(c.at)), c.usd] as [number, number])
    .filter(([t]) => t >= r.at.getTime() - CHART_BEFORE_MS && t <= r.at.getTime() + CHART_AFTER_MS);
  const step = Math.ceil(pts.length / CHART_MAX);
  return step > 1 ? pts.filter((_, i) => i % step === 0) : pts;
};
