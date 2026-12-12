import { randomUUID } from 'node:crypto';
import { AlarmPush, type I18n } from '@scry/shared';
import { eq, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { devices, incidentEvents, incidents, installs, watches } from '../db/schema.js';

/** SPEC §4.10 item 6: no ack within 45 s means the call was missed. */
export const MISSED_CALL_MS = 45_000;
export const SWEEP_INTERVAL_MS = 5_000;
/** SPEC §4.10 item 6: manual mode at level 3 rings again 2 minutes after the previous ring, at most twice. */
export const REPEAT_AFTER_MS = 120_000;
export const MAX_REPEATS = 2;

/** The one place that talks to FCM; tests pass a fake. */
export type PushTransport = (fcmToken: string, data: Record<string, string>) => Promise<void>;
type Log = { info(o: unknown, m?: string): void; warn(o: unknown, m?: string): void };

/**
 * Real transport over firebase-admin. `serviceAccountJson` = FCM_SERVICE_ACCOUNT. Unset or unusable: log once
 * (the error name only: parse errors echo the start of the value), return undefined, and the notifier skips sending.
 */
export async function fcmTransport(serviceAccountJson: string | undefined, log: Log): Promise<PushTransport | undefined> {
  if (!serviceAccountJson) { log.warn({}, 'FCM_SERVICE_ACCOUNT not set: alarm pushes are skipped'); return undefined; }
  try {
    const { cert, initializeApp } = await import('firebase-admin/app');
    const { getMessaging } = await import('firebase-admin/messaging');
    const messaging = getMessaging(initializeApp({ credential: cert(JSON.parse(serviceAccountJson)) }));
    return async (token, data) => { await messaging.send({ token, data, android: { priority: 'high' } }); };
  } catch (err) {
    log.warn({ errName: (err as { name?: string }).name }, 'FCM_SERVICE_ACCOUNT is unusable: alarm pushes are skipped');
    return undefined;
  }
}

export type NewIncident = {
  watchId: string; level: 1 | 2 | 3; signals: string[]; symbol: string | null; drill: boolean; headline: I18n;
  reason: string; statusText: string; tts: string; logoUrl?: string;
  /** The detector decides (level 3, or level 2 in Combat mode): only a ringing incident is pushed and gets the 45 s / repeat rules. */
  ring: boolean;
  executionId?: string; signature?: string; savedUsdEst?: string;
};
export type NotifierDeps = { db: PostgresJsDatabase; send?: PushTransport; now?: () => Date; log?: Log };

/** Sends to every device whose install signed in with `wallet`. Returns how many sends succeeded. */
async function pushTo(d: NotifierDeps, wallet: string, data: Record<string, string>): Promise<number> {
  if (!d.send) return 0;
  const rows = await d.db.select({ t: devices.fcmToken }).from(devices)
    .innerJoin(installs, eq(installs.installToken, devices.installToken)).where(eq(installs.wallet, wallet));
  let pushed = 0;
  for (const { t } of rows) {
    try { await d.send(t, data); pushed++; } catch (err) { d.log?.warn({ errName: (err as { name?: string }).name }, 'fcm send failed'); }
  }
  return pushed;
}
const flat = (push: AlarmPush) => Object.fromEntries(Object.entries(push).filter(([, v]) => v !== undefined)) as Record<string, string>;

/**
 * The only writer of incidents; the detector (scry-0ow.38) calls it. The incident, its signal event and (if `ring`)
 * the `call` event that starts the 45 s timer commit in ONE transaction; the push goes out after the commit, so a
 * missing transport, no devices or a failing send never loses the incident: it becomes missed after 45 s.
 */
export async function createIncident(d: NotifierDeps, n: NewIncident): Promise<{ id: string; pushed: number }> {
  const at = (d.now ?? (() => new Date()))();
  const [w] = await d.db.select().from(watches).where(eq(watches.id, n.watchId));
  if (!w) throw new Error('unknown watch');
  const id = randomUUID();
  const push = AlarmPush.parse({
    type: 'alarm', incidentId: id, level: String(n.level), mint: w.mint, symbol: n.symbol ?? '', logoUrl: n.logoUrl,
    reason: n.reason, status: n.executionId ? 'auto_executed' : 'manual_needed', statusText: n.statusText, tts: n.tts,
    signature: n.signature, cluster: w.cluster, drill: n.drill ? '1' : '0',
  });
  await d.db.transaction(async (tx) => {
    await tx.insert(incidents).values({
      id, watchId: n.watchId, level: String(n.level), signals: { codes: n.signals, symbol: n.symbol, drill: n.drill },
      headline: n.headline, startedAt: at, callStatus: 'pending',
      lastRingAt: n.ring ? at : null, ringCount: n.ring ? 1 : 0, executionId: n.executionId, savedUsdEst: n.savedUsdEst,
    });
    await tx.insert(incidentEvents).values({
      incidentId: id, ts: at, kind: 'signal', data: { text: { key: `event.signal.${n.signals[0] ?? 'S1'}`, params: n.headline.params } },
    });
    if (n.ring) await tx.insert(incidentEvents).values({
      incidentId: id, ts: at, kind: 'call', data: { text: { key: 'event.call.ring', params: {} }, push },
    });
  });
  return { id, pushed: n.ring ? await pushTo(d, w.wallet, flat(push)) : 0 };
}

/**
 * Marks pushed, un-acked incidents as missed. One statement, idempotent; a concurrent second sweep re-checks
 * `call_status` after the row lock and touches nothing. Returns the number of incidents newly marked.
 */
export async function sweepMissed(db: PostgresJsDatabase, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - MISSED_CALL_MS);
  const rows = await db.execute(sql`
    with m as (
      update incidents set call_status = 'missed'
      where call_status = 'pending' and last_ring_at <= ${cutoff.toISOString()}::timestamptz
      returning id)
    insert into incident_events (incident_id, ts, kind, data)
    select id, ${now.toISOString()}::timestamptz, 'call', '{"text":{"key":"event.call.missed","params":{}}}'::jsonb from m
    returning 1`);
  return rows.length;
}

/**
 * Repeat call (SPEC §4.10 item 6): a missed level-3 incident with no execution, not resolved, whose last ring is older
 * than REPEAT_AFTER_MS (`last_ring_at`) and which has rung fewer than 1 + MAX_REPEATS times (`ring_count`), goes back to `pending` and rings again.
 * One statement claims the row and writes the new ring event, so two workers never repeat the same call.
 * Ring state is the row's `last_ring_at` / `ring_count`; events are only the log (the push to repeat is read from the last one).
 */
export async function sweepRepeats(d: NotifierDeps, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - REPEAT_AFTER_MS).toISOString();
  const rows = await d.db.execute(sql`
    with c as (
      update incidents i set call_status = 'pending', last_ring_at = ${now.toISOString()}::timestamptz, ring_count = i.ring_count + 1
      where i.level = '3' and i.execution_id is null and i.resolved_at is null and i.call_status = 'missed'
        and i.last_ring_at <= ${cutoff}::timestamptz and i.ring_count < ${1 + MAX_REPEATS}
      returning i.id, i.ring_count - 1 as n,
        (select e.data -> 'push' from incident_events e where e.incident_id = i.id and e.data ? 'push' order by e.ts desc limit 1) as push,
        (select w.wallet from watches w where w.id = i.watch_id) as wallet),
    ins as (
      insert into incident_events (incident_id, ts, kind, data)
      select id, ${now.toISOString()}::timestamptz, 'call',
        jsonb_build_object('text', jsonb_build_object('key', 'event.call.repeat', 'params', jsonb_build_object('n', n)), 'push', push)
      from c)
    select push, wallet from c`);
  for (const r of rows) await pushTo(d, r.wallet as string, flat(AlarmPush.parse(r.push)));
  return rows.length;
}
