import { randomUUID } from 'node:crypto';
import { AlarmPush, NoticePush, type I18n } from '@scry/shared';
import { and, eq, isNull, max, ne, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { FINISHED } from '../trade/watches.js';
import { devices, executions, incidentEvents, incidents, installs, watches } from '../db/schema.js';

/** SPEC §4.10 item 6: no ack within 45 s means the call was missed. */
export const MISSED_CALL_MS = 45_000;
export const SWEEP_INTERVAL_MS = 5_000;
/** SPEC §4.10 item 6: manual mode at level 3 rings again 2 minutes after the previous ring, at most twice. */
export const REPEAT_AFTER_MS = 120_000;
export const MAX_REPEATS = 2;
/** An open incident with no execution whose last signal and last ring are both older than this is closed by the next signal, which opens a new one. */
export const INCIDENT_QUIET_MS = 6 * 3_600_000;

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
const flat = (push: AlarmPush | NoticePush) => Object.fromEntries(Object.entries(push).filter(([, v]) => v !== undefined)) as Record<string, string>;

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
 * than REPEAT_AFTER_MS (`last_ring_at`) whose latest claimed ring was level 3 (`signals.ringLevel`, else the row level) and has repeated fewer than MAX_REPEATS times since that claim (`signals.repeats`), goes back to `pending` and rings again.
 * One statement claims the row and writes the new ring event, so two workers never repeat the same call.
 * Ring state is the row's `last_ring_at` / `ring_count`; events are only the log (the push to repeat is read from the last one).
 */
export async function sweepRepeats(d: NotifierDeps, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - REPEAT_AFTER_MS).toISOString();
  const rows = await d.db.execute(sql`
    with c as (
      update incidents i set call_status = 'pending', last_ring_at = ${now.toISOString()}::timestamptz, ring_count = i.ring_count + 1,
        signals = i.signals || jsonb_build_object('repeats', coalesce((i.signals ->> 'repeats')::int, 0) + 1)
      where coalesce((i.signals ->> 'ringLevel')::int, i.level::int) = 3 and i.execution_id is null and i.resolved_at is null and i.call_status = 'missed'
        and i.last_ring_at <= ${cutoff}::timestamptz and coalesce((i.signals ->> 'repeats')::int, 0) < ${MAX_REPEATS}
      returning i.id, coalesce((i.signals ->> 'repeats')::int, 1) as n,
        (select e.data -> 'push' from incident_events e where e.incident_id = i.id and e.data ? 'push' order by e.ts desc, e.seq desc limit 1) as push,
        (select e.data -> 'exit' from incident_events e where e.incident_id = i.id and e.data ? 'push' order by e.ts desc, e.seq desc limit 1) as exit,
        (select w.wallet from watches w where w.id = i.watch_id) as wallet),
    ins as (
      insert into incident_events (incident_id, ts, kind, data)
      select id, ${now.toISOString()}::timestamptz, 'call',
        jsonb_build_object('text', jsonb_build_object('key', 'event.call.repeat', 'params', jsonb_build_object('n', n)), 'push', push) || case when exit is null then '{}'::jsonb else jsonb_build_object('exit', exit) end
      from c)
    select push, wallet from c`);
  for (const r of rows) await pushTo(d, r.wallet as string, flat(AlarmPush.parse(r.push)));
  return rows.length;
}

// --- Incident lifecycle for the detector (scry-0ow.38) ---
// Ownership: the detector writes the incident row, its signal events and the ring state (`call_status`, `last_ring_at`,
// `ring_count`), the `call` event and the push. The keeper alone writes `executions`, `incidents.execution_id`,
// `incidents.saved_usd_est`, the watch status and the `tx` event `event.auto_exit`.

export type OpenIncident = { watchId: string; level: 1 | 2 | 3; signals: string[]; symbol: string | null; drill: boolean; headline: I18n };
export type OpenState = { id: string; level: 1 | 2 | 3; executed: boolean; joined: boolean };

const isUnique = (e: unknown) => (e as { code?: string; cause?: { code?: string } })?.code === '23505' || (e as { cause?: { code?: string } })?.cause?.code === '23505';
type Tx = Pick<PostgresJsDatabase, 'select' | 'update' | 'insert'>;

/**
 * One call per signal: the open incident of the watch gets the signal (timeline event, level raised to the maximum, code added, the
 * headline follows a level at least as high), or a new incident is opened (no call, no push); a finished (EXECUTED / CANCELLED) watch gets neither and the answer is null. An incident with no execution that has been quiet for INCIDENT_QUIET_MS is closed here and a new one opened; otherwise it stays open until the exit settlement, a cancel or the keeper resolves it. The row is read FOR UPDATE inside the transaction, so a row
 * resolved by someone else is never joined; a concurrent open (another process, a restart racing the old one) hits the partial unique
 * index (SPEC 5.1) and joins the winner.
 */
export async function openOrJoinIncident(d: NotifierDeps, n: OpenIncident): Promise<OpenState | null> {
  const at = (d.now ?? (() => new Date()))();
  const signal = n.signals[0]!;
  const event = { incidentId: '', ts: at, kind: 'signal' as const, data: { text: { key: `event.signal.${signal}`, params: n.headline.params } } };
  for (let attempt = 0; ; attempt++) { // a lost race on the unique index joins the winner on the retry
    try {
      return await d.db.transaction(async (tx: Tx) => {
        // The watch row is read FOR SHARE first (watches before incidents, like every writer): the keeper's finalize and a cancel hold it
        // until they commit, so a signal that follows sees EXECUTED / CANCELLED and opens nothing. A finished watch gets no incident.
        const [w] = await tx.select({ status: watches.status }).from(watches).where(eq(watches.id, n.watchId)).for('share');
        if (!w || (FINISHED as readonly string[]).includes(w.status)) return null;
        let [row] = await tx.select().from(incidents).where(and(eq(incidents.watchId, n.watchId), isNull(incidents.resolvedAt))).for('update');
        if (row && row.executionId === null) {
          // quiet: no execution (finished or in flight), and nothing for INCIDENT_QUIET_MS: close it, a new one opens below
          const [s] = await tx.select({ t: max(incidentEvents.ts) }).from(incidentEvents).where(and(eq(incidentEvents.incidentId, row.id), eq(incidentEvents.kind, 'signal')));
          const last = Math.max(row.startedAt.getTime(), s?.t?.getTime() ?? 0, row.lastRingAt?.getTime() ?? 0);
          if (at.getTime() - last > INCIDENT_QUIET_MS && !(await tx.select({ id: executions.id }).from(executions).where(and(eq(executions.incidentId, row.id), ne(executions.status, 'failed'))).limit(1)).length) {
            await tx.update(incidents).set({ resolvedAt: at }).where(eq(incidents.id, row.id));
            row = undefined;
          }
        }
        if (row) {
          const sig = row.signals as { codes: string[]; symbol: string | null; drill: boolean };
          const level = Math.max(n.level, Number(row.level)) as 1 | 2 | 3;
          await tx.update(incidents).set({
            level: String(level), headline: n.level >= Number(row.level) ? n.headline : row.headline,
            signals: { ...sig, codes: sig.codes.includes(signal) ? sig.codes : [...sig.codes, signal] },
          }).where(eq(incidents.id, row.id));
          await tx.insert(incidentEvents).values({ ...event, incidentId: row.id });
          return { id: row.id, level, executed: row.executionId !== null, joined: true };
        }
        const id = randomUUID();
        await tx.insert(incidents).values({
          id, watchId: n.watchId, level: String(n.level), signals: { codes: n.signals, symbol: n.symbol, drill: n.drill },
          headline: n.headline, startedAt: at, callStatus: 'pending',
        });
        await tx.insert(incidentEvents).values({ ...event, incidentId: id });
        return { id, level: n.level, executed: false, joined: false };
      });
    } catch (e) { if (!isUnique(e) || attempt > 1) throw e; }
  }
}

/** After a restart: the open incident of a watch with the last time each signal was logged (to seed the dedupe). */
export async function loadOpenIncident(db: PostgresJsDatabase, watchId: string): Promise<{ id: string; level: 1 | 2 | 3; signalAt: Record<string, Date> } | undefined> {
  const [row] = await db.select().from(incidents).where(and(eq(incidents.watchId, watchId), isNull(incidents.resolvedAt)));
  if (!row) return undefined;
  const ev = await db.select().from(incidentEvents).where(and(eq(incidentEvents.incidentId, row.id), eq(incidentEvents.kind, 'signal')));
  const signalAt: Record<string, Date> = {};
  for (const e of ev) {
    const code = ((e.data as { text?: { key?: string } }).text?.key ?? '').replace('event.signal.', '');
    if (code && (!signalAt[code] || signalAt[code]! < e.ts)) signalAt[code] = e.ts;
  }
  return { id: row.id, level: Number(row.level) as 1 | 2 | 3, signalAt };
}

/**
 * Claims the ring of an open incident in ONE statement; only the winner pushes and calls the keeper hook. The claim holds when the row is
 * not resolved, has no execution, and either never rang, or the new `rank` (action strength) is above the rank that rang, or the last
 * ring is older than `dedupeMs`. `signals.ring` / `signals.ringLevel` are the rank and level of the LATEST claimed ring (overwritten, not a
 * maximum), and every claim starts its own repeat count (`signals.repeats = 0`, see `sweepRepeats`).
 */
export async function claimRing(d: NotifierDeps, id: string, rank: number, level: 1 | 2 | 3, dedupeMs: number): Promise<boolean> {
  const at = (d.now ?? (() => new Date()))();
  const rows = await d.db.execute(sql`
    update incidents set call_status = 'pending', last_ring_at = ${at.toISOString()}::timestamptz, ring_count = ring_count + 1,
      signals = signals || jsonb_build_object('ring', ${rank}::int, 'ringLevel', ${level}::int, 'repeats', 0)
    where id = ${id}::uuid and resolved_at is null and execution_id is null
      and (ring_count = 0 or coalesce((signals ->> 'ring')::int, 0) < ${rank}::int or last_ring_at <= ${new Date(at.getTime() - dedupeMs).toISOString()}::timestamptz)
    returning id`);
  return rows.length > 0;
}

export type Alarm = {
  level: 1 | 2 | 3; symbol: string | null; drill: boolean; logoUrl?: string;
  reason: string; statusText: string; tts: string;
  /** From the keeper's `executed` result: the alarm goes out as `auto_executed` with the signature. */
  signature?: string;
  /** What kind of exit update this is; stored next to `push` as `incident_events.data.exit`, and the rule of `updateAlarm` reads it, never the text. `executed` is implied by `signature`. */
  exit?: 'in_progress' | 'did_not_run';
};

/** True (SQL) when nothing is left to exit: the incident is resolved or its watch is finished. A "did not run" alarm is never raised then. */
const exitOver = (id: string) => sql`exists (select 1 from incidents i join watches w on w.id = i.watch_id where i.id = ${id}::uuid and (i.resolved_at is not null or w.status in (${sql.join(FINISHED.map((x) => sql`${x}`), sql`, `)})))`;

const exitOf = (a: Alarm) => { const exit = a.signature ? 'executed' : a.exit; return exit ? { exit } : {}; };

async function pushOf(d: NotifierDeps, id: string, a: Alarm) {
  const [r] = await d.db.select({ w: watches }).from(incidents).innerJoin(watches, eq(watches.id, incidents.watchId)).where(eq(incidents.id, id));
  if (!r) throw new Error('unknown incident');
  const push = AlarmPush.parse({
    type: 'alarm', incidentId: id, level: String(a.level), mint: r.w.mint, symbol: a.symbol ?? '', logoUrl: a.logoUrl,
    reason: a.reason, status: a.signature ? 'auto_executed' : 'manual_needed', statusText: a.statusText, tts: a.tts,
    signature: a.signature, cluster: r.w.cluster, drill: a.drill ? '1' : '0',
  });
  return { push, wallet: r.w.wallet };
}

/**
 * Phase 2: the call. Ring state on the row (written by `claimRing` when `claimed`), the `call` event with the push, the push after the commit. Only calls are pushed:
 * the app rings a full-screen call for every `type=alarm` push and the contract has no notification-only push (ADR pending).
 */
export async function raiseAlarm(d: NotifierDeps, id: string, a: Alarm, opts: { claimed?: boolean } = {}): Promise<{ pushed: number }> {
  const at = (d.now ?? (() => new Date()))();
  const { push, wallet } = await pushOf(d, id, a);
  const skipped = await d.db.transaction(async (tx) => {
    if (a.exit === 'did_not_run' && (await tx.execute(sql`select ${exitOver(id)} as over`))[0]?.over) return true; // the user exited between the caller's check and now
    if (!opts.claimed) await tx.update(incidents).set({ callStatus: 'pending', lastRingAt: at, ringCount: sql`${incidents.ringCount} + 1` }).where(eq(incidents.id, id)); // else `claimRing` did it
    await tx.insert(incidentEvents).values({ incidentId: id, ts: at, kind: 'call', data: { text: { key: 'event.call.ring', params: {} }, push, ...exitOf(a) } });
    return false;
  });
  if (skipped) return { pushed: 0 };
  return { pushed: await pushTo(d, wallet, flat(push)) };
}

/**
 * Follow-up alarm (the keeper finished after the call went out): replaces the stored push of the last `call` event and sends it; no new ring.
 * Once per outcome, whoever asks and however many race: an `auto_executed` push replaces anything but another `auto_executed`, a
 * `manual_needed` one only a different text, and never over an `auto_executed` one (the exit happened: a late "did not run" is wrong). Once a "did not run" text
 * is stored, only `auto_executed` replaces it: a "did not run" is also never raised for a resolved incident or a finished watch (the user exited by hand after the "in progress" ring). A second, different reason (the user exited by hand, the next pass says `watch_not_armed`) must not ring again. The check and the write are one statement, so a loser sends nothing.
 */
export async function updateAlarm(d: NotifierDeps, id: string, a: Alarm): Promise<{ pushed: number }> {
  const { push, wallet } = await pushOf(d, id, a);
  const exit = exitOf(a).exit ?? null;
  // The stored kind: the marker, else (rows written before the marker existed) the old English prefix. ponytail: drop the fallback once old incidents are closed.
  const stored = sql`coalesce(data->>'exit', case when data->'push'->>'statusText' like 'Auto-exit did not run%' then 'did_not_run' end, '')`;
  const done = await d.db.execute(sql`
    update incident_events set data = jsonb_set(data, '{push}', ${JSON.stringify(push)}::jsonb) || ${JSON.stringify(exit ? { exit } : {})}::jsonb
    where id = (select e.id from incident_events e where e.incident_id = ${id}::uuid and e.data ? 'push' order by e.ts desc, e.seq desc limit 1)
      and not (data->'push'->>'status' = ${push.status}::text and (${push.status}::text = 'auto_executed' or data->'push'->>'statusText' = ${push.statusText}::text))
      and not (${push.status}::text = 'manual_needed' and data->'push'->>'status' = 'auto_executed')
      and not (${push.status}::text = 'manual_needed' and ${stored} = 'did_not_run')
      and not (coalesce(${exit}::text, '') = 'did_not_run' and ${exitOver(id)})
    returning id`);
  if (!done.length) return { pushed: 0 };
  return { pushed: await pushTo(d, wallet, flat(push)) };
}

export type Notice = { level: 1 | 2; style: 'quiet' | 'headsup'; symbol: string | null; drill: boolean; logoUrl?: string; reason: string; detail?: string; exit: boolean };

/**
 * Notification-only push (ADR-0022) for a silent / heads-up action. The "last sent" state is `incidents.signals.notice` ({level, reason}); the
 * check and the write are ONE statement, so of two racing passes only one sends. It sends when nothing was sent yet, the level rose, or the
 * reason changed at the same level. Never after a ring (`ring_count > 0`: the app removes the notice itself), an execution, or a resolve.
 * The quiet style never carries the exit button (the ADR shows it on the heads-up only). Returns the number of devices reached.
 */
export async function raiseNotice(d: NotifierDeps, id: string, n: Notice): Promise<{ pushed: number }> {
  const claimed = await d.db.execute(sql`
    update incidents set signals = signals || jsonb_build_object('notice', jsonb_build_object('level', ${n.level}::int, 'reason', ${n.reason}::text))
    where id = ${id}::uuid and resolved_at is null and execution_id is null and ring_count = 0
      and (signals -> 'notice' is null or (signals #>> '{notice,level}')::int < ${n.level}::int
        or ((signals #>> '{notice,level}')::int = ${n.level}::int and signals #>> '{notice,reason}' <> ${n.reason}::text))
    returning id`);
  if (!claimed.length) return { pushed: 0 };
  const [r] = await d.db.select({ w: watches }).from(incidents).innerJoin(watches, eq(watches.id, incidents.watchId)).where(eq(incidents.id, id));
  if (!r) throw new Error('unknown incident');
  const push = NoticePush.parse({
    type: 'notice', incidentId: id, level: String(n.level), style: n.style, mint: r.w.mint, symbol: n.symbol ?? '', logoUrl: n.logoUrl,
    reason: n.reason, detail: n.detail, exit: n.exit && n.style === 'headsup' ? '1' : '0', cluster: r.w.cluster, drill: n.drill ? '1' : '0',
  });
  return { pushed: await pushTo(d, r.w.wallet, flat(push)) };
}
