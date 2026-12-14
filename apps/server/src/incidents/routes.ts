import { CallStatus, INSTALL_HEADER, Incident, IncidentDetail, routes } from '@scry/shared';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Uuid } from '../api/ids.js';
import { fail, within } from '../api/errors.js';
import { DAY_MS, type CgClient } from '../cg/client.js';
import { parseOhlcv } from '../detector/cgshapes.js';
import { devices, executions, incidentEvents, incidents, installs, watches } from '../db/schema.js';

type Hook = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
const Signals = z.object({ codes: z.array(z.string()), symbol: z.string().nullable(), drill: z.boolean() });
const ACK_STATUS = { answer: 'answered', exit_100: 'answered', exit_50: 'answered', decline: 'declined', dismiss: 'declined', missed: 'missed' } as const;

/** SPEC 7.6: the chart runs from 5 minutes before the incident to 60 minutes after it, one point per 15 s candle. */
const CHART_BEFORE_MS = 5 * 60_000, CHART_AFTER_MS = 60 * 60_000, CANDLE_SEC = 15, CANDLE_MS = CANDLE_SEC * 1000;
/** Open window: one call per candle bucket, shared by all viewers (the key moves every bucket). Not CG_TTL.ohlcvSecond (5 s), which other code uses. */
export const CHART_OPEN_TTL_SEC = CANDLE_SEC;
/** The window counts as closed only this long after its end, so the last candles are indexed before the series is cached for a day. */
export const CHART_SETTLE_MS = 2 * 60_000;
/** The detail route never waits longer than this for the chart. */
export const CHART_DEADLINE_MS = 1500;
/** Once the window is closed the series cannot change: an old incident costs one credit, once. */
export const CHART_CLOSED_TTL_SEC = DAY_MS / 1000;
const CHART_LIMIT = 300; // 65 min of 15 s candles = 260 rows

type PricePoint = IncidentDetail['chart'][number];

/** The series of a drill incident comes from its drill pack (`createDrillChart` in drill/view.ts, wired in api/app.ts). Empty without one. */
export type DrillChart = (incidentId: string) => Promise<PricePoint[]>;
export const drillChart: DrillChart = async () => [];

/** Price of the watched token in USD; [] (never a throw) when there is no source, no data, or the read is late or fails. */
async function loadChart(cg: CgClient | undefined, row: Row, drill: DrillChart | false, nowMs: number, log: (e: unknown) => void): Promise<PricePoint[]> {
  const { pool, mint, cluster } = row.w;
  if (drill) return drill(row.i.id).catch((e) => (log(e), []));
  if (!cg || !pool || cluster !== 'mainnet') return []; // CoinGecko has no devnet data
  const start = row.i.startedAt.getTime();
  const from = start - CHART_BEFORE_MS, windowEnd = start + CHART_AFTER_MS;
  const open = nowMs < windowEnd + CHART_SETTLE_MS, to = Math.min(windowEnd, nowMs);
  // open window: the key moves with 15 s buckets so the short TTL works; closed: a fixed key (+1 s never equals an open key)
  const before = open ? Math.min(Math.ceil(to / CANDLE_MS) * CANDLE_SEC, Math.floor(windowEnd / 1000)) : Math.floor(windowEnd / 1000) + 1;
  try {
    const { data } = await within(cg.get(`/onchain/networks/solana/pools/${pool}/ohlcv/second`,
      // token=<mint>: the price of the watched token whichever side of the pool it is on (default is the base side)
      { aggregate: CANDLE_SEC, before_timestamp: before, limit: CHART_LIMIT, currency: 'usd', token: mint },
      { ttlSec: open ? CHART_OPEN_TTL_SEC : CHART_CLOSED_TTL_SEC, priority: 2 }), CHART_DEADLINE_MS);
    const seen = new Set<number>();
    return parseOhlcv(data).filter((c) => c.at >= from && c.at <= to && !seen.has(c.at) && seen.add(c.at)).map((c) => [c.at, c.close]);
  } catch (e) { log(e); return []; }
}

const select = (db: PostgresJsDatabase) => db.select({
  i: incidents, w: watches, tx: executions.signature,
}).from(incidents).innerJoin(watches, eq(watches.id, incidents.watchId))
  .leftJoin(executions, eq(executions.id, incidents.executionId));
type Row = Awaited<ReturnType<ReturnType<typeof select>['limit']>>[number];

function toIncident({ i, w, tx }: Row): Incident {
  const s = Signals.safeParse(i.signals).data ?? { codes: [], symbol: null, drill: false }; // one odd row must not 500 the list
  return Incident.parse({
    id: i.id, mint: w.mint, symbol: s.symbol, level: Number(i.level), signal: s.codes[0] ?? 'S1',
    status: i.executionId ? 'auto_executed' : i.resolvedAt ? 'resolved' : 'manual_needed', // a confirmed execution wins: resolved is for incidents closed without one
    drill: s.drill, cluster: w.cluster, headline: i.headline, executionTx: tx ?? null,
    savedUsd: i.savedUsdEst === null ? null : Number(i.savedUsdEst), call: i.lastRingAt ? CallStatus.parse(i.callStatus) : null, // never rang: no call
    createdAt: i.startedAt.toISOString(),
  });
}

export async function incidentRoutes(app: FastifyInstance, o: { db: PostgresJsDatabase; devicesAuth: Hook; ackAuth: Hook; jwt: Hook; cg?: CgClient; now?: () => number; drillChart?: DrillChart }) {
  const { db } = o;
  const installOf = (req: FastifyRequest) => req.headers[INSTALL_HEADER] as string;

  const r1 = routes.devices;
  app.route({ method: r1.method, url: r1.path, preHandler: o.devicesAuth, handler: async (req, reply) => {
    const body = r1.body.safeParse(req.body);
    if (!body.success) return fail(reply, 400, 'bad_request', 'invalid body');
    const installToken = installOf(req);
    // the wallet is resolved through `installs` at use time, never copied here
    const v = { installToken, fcmToken: body.data.fcmToken, locale: body.data.locale,
      alarmPrefs: { sensitivity: body.data.sensitivity, appVersion: body.data.appVersion } };
    await db.transaction(async (tx) => {
      // a token is owned by one install: the previous owner (reinstall) loses it
      await tx.delete(devices).where(and(eq(devices.fcmToken, v.fcmToken), ne(devices.installToken, installToken)));
      await tx.insert(devices).values(v).onConflictDoUpdate({ target: devices.installToken, set: { ...v } });
    });
    return r1.response.parse({ ok: true });
  } });

  const r2 = routes.incidents;
  app.route({ method: r2.method, url: r2.path, preHandler: o.jwt, handler: async (req) =>
    r2.response.parse({ incidents: (await select(db).where(eq(watches.wallet, req.wallet!)).orderBy(desc(incidents.startedAt), desc(incidents.id)).limit(100)).map(toIncident) }) });

  const r3 = routes.incident;
  app.route({ method: r3.method, url: r3.path, preHandler: o.jwt, handler: async (req, reply) => {
    const id = Uuid.safeParse((req.params as { id: string }).id);
    const [row] = id.success ? await select(db).where(and(eq(incidents.id, id.data), eq(watches.wallet, req.wallet!))).limit(1) : [];
    if (!row) return fail(reply, 404, 'not_found', 'incident not found');
    const ev = await db.select().from(incidentEvents).where(eq(incidentEvents.incidentId, row.i.id)).orderBy(incidentEvents.ts, incidentEvents.seq);
    const events = ev.map((e) => {
      const d = e.data as { text?: unknown; tx?: string };
      return { at: e.ts.toISOString(), kind: e.kind, text: d.text ?? { key: `event.${e.kind}` }, tx: d.tx ?? null };
    });
    const inc = toIncident(row);
    const chart = await loadChart(o.cg, row, inc.drill && (o.drillChart ?? drillChart), (o.now ?? Date.now)(), (e) => req.log.debug({ err: e instanceof Error ? e.message : String(e) }, 'incident chart unavailable'));
    return r3.response.parse(IncidentDetail.parse({ ...inc, events, chart }));
  } });

  const r4 = routes.incidentAck;
  app.route({ method: r4.method, url: r4.path, preHandler: o.ackAuth, handler: async (req, reply) => {
    const body = r4.body.safeParse(req.body);
    const id = Uuid.safeParse((req.params as { id: string }).id);
    if (!body.success || !id.success) return fail(reply, 400, 'bad_request', 'invalid request');
    // ADR-0007: the incident must be addressed to the wallet this install signed in with
    const [hit] = await db.select({ id: incidents.id }).from(incidents)
      .innerJoin(watches, eq(watches.id, incidents.watchId))
      .innerJoin(installs, and(eq(installs.wallet, watches.wallet), eq(installs.installToken, installOf(req))))
      .where(eq(incidents.id, id.data)).limit(1);
    if (!hit) return fail(reply, 404, 'not_found', 'incident not found');
    await db.transaction(async (tx) => {
      // first ack wins (a late one after "missed" still counts and stops the repeat call); a repeat changes nothing
      const done = await tx.update(incidents).set({ callStatus: ACK_STATUS[body.data.action] })
        .where(and(eq(incidents.id, id.data), inArray(incidents.callStatus, ['pending', 'missed']))).returning({ id: incidents.id });
      if (done.length) await tx.insert(incidentEvents).values({
        incidentId: id.data, kind: 'ack', data: { text: { key: `event.ack.${body.data.action}`, params: {} } },
      });
    });
    return r4.response.parse({ ok: true });
  } });
}
