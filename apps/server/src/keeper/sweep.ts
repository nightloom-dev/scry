import { AlarmPush } from '@scry/shared';
import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { autoExitStatusText, didNotRunText, type AutoExit } from '../detector/detector.js';
import { updateAlarm, type Alarm, type PushTransport } from '../incidents/notifier.js';
import { KEEPER_CONFIRM_WAIT_MS, KEEPER_FINALIZE_BOUND_MS } from './keeper.js';

/** While a resent transaction is `sent`, "did not run" waits at most this long after the incident's first send. */
export const MANUAL_AFTER_MS = 120_000;
export const KEEPER_SENT_SWEEP_MS = 15_000;
/** Rows handled in one pass, oldest first: a backlog drains over several passes instead of one long one. */
export const KEEPER_SENT_SWEEP_BATCH = 20;
/** A live call is at most this long: confirm wait, then finalize, plus a margin for the database and a slow start (about 60 s in all). The sweep never takes younger rows. */
export const KEEPER_SENT_SWEEP_AFTER_MS = KEEPER_CONFIRM_WAIT_MS + KEEPER_FINALIZE_BOUND_MS + 30_000;
/** Older `sent` rows are only reconciled (landed: finalize; expired: `failed`); the exit policy is not run again for an incident this old. */
export const KEEPER_SENT_RECONCILE_ONLY_MS = 10 * 60_000;

export type SentSweepDeps = { db: PostgresJsDatabase; autoExit: AutoExit; /** Settles a `sent` row and never sends. */ reconcile: AutoExit; send?: PushTransport; now?: () => Date; log?: { warn(o: object, msg: string): void };
  /** True once leadership is lost: the pass finishes its current step and skips the rest (no new row; a row whose keeper call finished still gets its alarm update). */ stop?: () => boolean };

/**
 * Finishes executions that stayed `sent` after their call gave up (confirmation_timeout, SIGTERM, crash): nobody else
 * ever looks at them again. Only rows older than KEEPER_SENT_SWEEP_AFTER_MS (counted from the `keeper.send` audit row) are
 * taken, so a call that is still waiting or finalizing is not raced. The bare keeper resolves the row by signature (never a second
 * send); a row still pending is left for the next pass. Landed: watch EXECUTED, incident linked, one `tx` event, and the alarm
 * becomes `auto_executed`. A row older than KEEPER_SENT_RECONCILE_ONLY_MS is only settled, never exited again. An execution that
 * ends `failed` with no exit after it turns the alarm into "Auto-exit did not run: <reason>". Both updates are once per outcome
 * (`updateAlarm`). Sequential, so a pass costs at most rows x the keeper's per-call bounds. Returns the number of rows handled.
 */
export async function sweepSent(d: SentSweepDeps): Promise<number> {
  const now = (d.now ?? (() => new Date()))();
  const rows = (await d.db.execute(sql`
    select e.id, e.incident_id, e.watch_id, a.ts
    from executions e join audit_log a on a.action = 'keeper.send' and a.data->>'signature' = e.signature
    where e.status = 'sent' and e.incident_id is not null and a.ts < ${new Date(now.getTime() - KEEPER_SENT_SWEEP_AFTER_MS).toISOString()}::timestamptz
    order by a.ts, e.id limit ${KEEPER_SENT_SWEEP_BATCH}`)) as unknown as { id: string; incident_id: string; watch_id: string; ts: string | Date }[];
  for (const r of rows) {
    if (d.stop?.()) break;
    const old = now.getTime() - new Date(r.ts).getTime() > KEEPER_SENT_RECONCILE_ONLY_MS;
    const res = await (old ? d.reconcile : d.autoExit)({ incidentId: r.incident_id, watchId: r.watch_id });
    try {
      if (res.status === 'executed') await lateAlarm(d, r.incident_id, (x) => ({ signature: res.signature, statusText: autoExitStatusText(res, x.symbol), tts: x.tts.replace(/\. Auto exit .*$/, '. Auto exit executed.') }));
      // `confirmed`: the exit happened. `sent`: a new transaction of the policy may still land, and "did not run" would be the first of two wrong calls,
      // but only until MANUAL_AFTER_MS after the first send of the incident (the policy can resend after every expired blockhash: no cap per incident)
      else if ((await d.db.execute(sql`select 1 from executions where id = ${r.id}::uuid and status = 'failed'
        and not exists (select 1 from executions s where s.watch_id = ${r.watch_id}::uuid and s.status = 'confirmed')
        and (not exists (select 1 from executions s where s.watch_id = ${r.watch_id}::uuid and s.status = 'sent')
          or (select min(a2.ts) from executions e2 join audit_log a2 on a2.action = 'keeper.send' and a2.data->>'signature' = e2.signature where e2.incident_id = ${r.incident_id}::uuid)
            < ${new Date(now.getTime() - MANUAL_AFTER_MS).toISOString()}::timestamptz)`)).length) {
        d.log?.warn({ incidentId: r.incident_id, reason: res.reason }, 'auto-exit did not run');
        await lateAlarm(d, r.incident_id, (x) => ({ statusText: didNotRunText(res.reason), tts: x.tts.replace(/\. Auto exit .*$/, '. Auto exit did not run. Exit manually.'), exit: 'did_not_run' }));
      }
    } catch (e) { d.log?.warn({ errName: (e as Error).name }, 'sent sweep: follow-up alarm failed'); }
  }
  return rows.length;
}

/** The ring already went out with another text (or never did): rewrite the last call's push. No call event = nothing to update. */
async function lateAlarm(d: SentSweepDeps, incidentId: string, change: (stored: AlarmPush) => Pick<Alarm, 'statusText' | 'tts' | 'exit'> & { signature?: string }): Promise<void> {
  const [ev] = (await d.db.execute(sql`
    select data->'push' as push from incident_events where incident_id = ${incidentId}::uuid and data ? 'push' order by ts desc, seq desc limit 1`)) as unknown as { push: unknown }[];
  const p = ev ? AlarmPush.safeParse(ev.push) : null;
  if (!p?.success) return;
  const x = p.data;
  await updateAlarm({ db: d.db, send: d.send, now: d.now }, incidentId, {
    level: Number(x.level) as 1 | 2 | 3, symbol: x.symbol || null, drill: x.drill === '1', ...(x.logoUrl ? { logoUrl: x.logoUrl } : {}), reason: x.reason, ...change(x),
  });
}
