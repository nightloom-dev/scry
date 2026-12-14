// Detector orchestration (SPEC 7.3-7.6): engine signals -> dedupe -> escalation -> incident, alarm push and the auto-exit hook.
// Dedupe is per watch (one user's alarm) and signal; an open incident of the watch collects further signals.
import type { Cluster } from '@scry/shared';
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { watches } from '../db/schema.js';
import { FINISHED } from '../trade/watches.js';
import { claimRing, loadOpenIncident, openOrJoinIncident, raiseAlarm, raiseNotice, updateAlarm, type Alarm, type PushTransport } from '../incidents/notifier.js';
import { AUTO_EXIT_RING_BUDGET_MS, DEDUPE_MS, MAJOR_MINTS, STABLE_MINTS, type Action } from './detector.config.js';
import { SignalEngine, type EngineEvent, type Signal, type TrackMeta } from './engine.js';
import { ACTION_RANK, AlarmBook, decideAction } from './escalation.js';
import { metrics as defaultMetrics, type Metrics } from './metrics.js';
import { noticeDetail, textsFor, type AlarmTexts } from './texts.js';

/**
 * What the keeper's auto-exit entry point looks like (declared here structurally; the lead wires the keeper to it). The keeper is the
 * only writer of the executions row, incidents.execution_id, incidents.saved_usd_est, the watch status and the `event.auto_exit` event.
 */
export type AutoExitResult =
  | { status: 'executed'; stage: 'A' | 'B'; signature: string; executionId: string; amountOut: bigint | null; latencyMs: number; savedUsdEst: number | null }
  | { status: 'manual'; reason: string };
export type AutoExit = (a: { incidentId: string; watchId: string }) => Promise<AutoExitResult>;
/** Injectable timer (tests drive it by hand). */
export type Timer = (ms: number) => { promise: Promise<void>; cancel: () => void };
const realTimer: Timer = (ms) => { let t: NodeJS.Timeout; const promise = new Promise<void>((r) => { t = setTimeout(r, ms); }); return { promise, cancel: () => clearTimeout(t) }; };

export type WatchRow = {
  id: string; wallet: string; mint: string; pool: string | null; cluster: Cluster; dex: string;
  mode: 'auto' | 'call_only' | 'pin'; sensitivity: string; status: string; protectedAmount: bigint | null;
  symbol: string | null; drill: boolean;
};
export const objectKey = (cluster: string, mint: string) => `${cluster}:${mint}`;
const kindOf = (mint: string) => (STABLE_MINTS.includes(mint) ? 'stable' : MAJOR_MINTS.includes(mint) ? 'major' : 'pool') as TrackMeta['kind'];

export type DetectorDeps = {
  db: PostgresJsDatabase; send?: PushTransport; autoExit?: AutoExit; now?: () => number; metrics?: Metrics; timer?: Timer;
  log?: { warn(o: unknown, m?: string): void };
};
/** The alarm belongs to the signal that fired now: its level and its texts. */
type Ringing = { id: string; level: 1 | 2 | 3; top: AlarmTexts };
/** Ringing actions (a full-screen call, `AlarmPush`). `silent` and `headsup` send a `NoticePush` instead (ADR-0022, `raiseNotice`). */
const PUSH_ACTIONS: ReadonlySet<Action> = new Set<Action>(['call', 'call_autoexit']);

/** The ring text while the keeper is still working; the sent-execution sweep tests store the same one. */
export const AUTO_EXIT_IN_PROGRESS = { statusText: 'Auto-exit in progress. You can also exit manually', tts: 'Auto exit is in progress. You can also exit manually.' };

/** The line under an `auto_executed` alarm; shared with the sent-execution sweep. */
export const autoExitStatusText = (r: Extract<AutoExitResult, { status: 'executed' }>) =>
  `Auto-exit executed in ${(r.latencyMs / 1000).toFixed(1)} s${r.savedUsdEst !== null && r.savedUsdEst > 0 ? ` · saved $${Math.round(r.savedUsdEst)}` : ''}`;

export class Detector {
  readonly engine = new SignalEngine();
  private book = new AlarmBook();
  private watches = new Map<string, WatchRow>();
  private byObject = new Map<string, WatchRow[]>();
  private meta = new Map<string, TrackMeta>();
  private restored = new Set<string>();
  private queue = new Map<string, Promise<void>>();
  private pending = new Set<Promise<void>>();
  private now: () => number;
  private metrics: Metrics;
  private timer: Timer;

  constructor(private d: DetectorDeps) { this.now = d.now ?? Date.now; this.metrics = d.metrics ?? defaultMetrics; this.timer = d.timer ?? realTimer; }

  /** Replaces the watch list (the worker re-reads it from the database on an interval). */
  setWatches(rows: WatchRow[]): void {
    const next = new Map(rows.map((w) => [w.id, w]));
    for (const id of this.watches.keys()) if (!next.has(id)) { this.book.forget(id); this.restored.delete(id); }
    this.watches = next;
    this.byObject = new Map();
    for (const w of rows) {
      const o = objectKey(w.cluster, w.mint);
      this.byObject.set(o, [...(this.byObject.get(o) ?? []), w]);
      if (!this.meta.has(o)) this.meta.set(o, { kind: kindOf(w.mint), cp: w.dex === 'pumpswap' });
    }
    for (const o of [...this.meta.keys()]) if (!this.byObject.has(o)) { this.engine.untrack(o); this.meta.delete(o); }
    for (const o of this.byObject.keys()) this.engine.track(o, this.meta.get(o)!);
  }
  /** Insider set, creator, top holders, supply of a watched object (the insider job). */
  setInsiderData(object: string, data: Partial<TrackMeta>): void {
    const m = this.meta.get(object);
    if (!m) return;
    Object.assign(m, data);
    this.engine.track(object, m);
  }
  objects(): string[] { return [...this.byObject.keys()]; }
  watchesOf(object: string): WatchRow[] { return this.byObject.get(object) ?? []; }
  /** Resolves when the follow-ups of slow auto-exits are done (tests, shutdown). */
  async idle(): Promise<void> { while (this.pending.size) await Promise.all([...this.pending]); }

  /** Feeds one event; resolves when every incident/alarm it caused is written. `rx` = wall time the event reached us (latency metric). */
  async ingest(ev: EngineEvent, rx: number = this.now()): Promise<Signal[]> {
    const signals = this.engine.ingest(ev);
    const jobs: Promise<void>[] = [];
    for (const w of this.byObject.get(ev.object) ?? []) for (const s of signals) jobs.push(this.enqueue(w.id, () => this.handle(w, s, rx)));
    await Promise.all(jobs);
    return signals;
  }

  private enqueue(key: string, fn: () => Promise<void>): Promise<void> {
    const p = (this.queue.get(key) ?? Promise.resolve()).then(fn).catch((e: Error | null) => this.d.log?.warn({ errName: e?.name }, 'detector effect failed'));
    this.queue.set(key, p);
    return p;
  }
  private nd(now: number) { return { db: this.d.db, send: this.d.send, now: () => new Date(now) }; }

  /** First signal for a watch since this process started: seed the dedupe state from the open incident in the database. */
  private async restore(w: WatchRow): Promise<void> {
    this.restored.add(w.id);
    const row = await loadOpenIncident(this.d.db, w.id);
    if (row) for (const [code, at] of Object.entries(row.signalAt)) this.book.seed(w.id, code, row.level, at.getTime());
  }

  private async handle(w: WatchRow, s: Signal, rx: number): Promise<void> {
    if (!this.restored.has(w.id)) await this.restore(w);
    if (this.book.observe(w.id, s.id, s.level, s.at) === 'suppress') return;
    const now = this.now();
    this.metrics.observe('detector_event_to_decision_ms', this.now() - rx);
    const tx = textsFor(s, w.mint);
    const nd = this.nd(now);
    // The database decides: the signal joins whatever incident is open right now (or opens one); a resolved row gets nothing.
    const o = await openOrJoinIncident(nd, { watchId: w.id, level: s.level, signals: [s.id], symbol: w.symbol, drill: w.drill, headline: tx.headline });
    if (!o) return; // the watch finished meanwhile (executed or cancelled): nothing to record or ring
    // The action comes from THIS signal; the incident row's level is the highest so far and is for display only.
    const action = decideAction(s.level, w.sensitivity, w.mode, w.status);
    if (action === 'silent' || action === 'headsup') {
      if (!(await this.live(w))) return;
      // exit button only where the manual exit route can sell: a pin is a bookmark without a position
      await raiseNotice(nd, o.id, {
        level: Math.min(s.level, 2) as 1 | 2, style: action === 'silent' ? 'quiet' : 'headsup', symbol: w.symbol, drill: w.drill,
        reason: tx.reason, detail: noticeDetail(s, w.mode), exit: w.mode !== 'pin',
      });
      return;
    }
    if (!PUSH_ACTIONS.has(action)) return;
    if (!(await this.live(w))) return;
    if (!(await claimRing(nd, o.id, ACTION_RANK[action], s.level, DEDUPE_MS))) return; // another detector (or an earlier ring) has it
    await this.act(w, { id: o.id, level: s.level, top: tx }, action, now);
  }

  /** A watch cancelled or executed in the meantime must not ring (re-read just before the alarm). */
  private async live(w: WatchRow): Promise<boolean> {
    const [r] = await this.d.db.select({ status: watches.status }).from(watches).where(eq(watches.id, w.id));
    return r !== undefined && !(FINISHED as readonly string[]).includes(r.status);
  }

  private async act(w: WatchRow, st: Ringing, action: Action, now: number): Promise<void> {
    const nd = this.nd(now);
    const sym = w.symbol ?? 'Token';
    const base = { level: st.level, symbol: w.symbol, drill: w.drill, reason: st.top.reason };
    const manual = (statusText: string, tail: string, exit?: Alarm['exit']) => raiseAlarm(nd, st.id, { ...base, statusText, tts: `${sym}: ${st.top.tts}. ${tail}`, exit }, { claimed: true });
    const executed = (r: Extract<AutoExitResult, { status: 'executed' }>): Alarm => ({
      ...base, signature: r.signature, tts: `${sym}: ${st.top.tts}. Auto exit executed.`,
      statusText: autoExitStatusText(r),
    });
    if (action === 'call') { await manual('Manual exit needed', 'Open SCRY to exit.'); return; }

    // call_autoexit: hand over to the keeper and wait at most AUTO_EXIT_RING_BUDGET_MS before ringing
    const hook: Promise<AutoExitResult> = Promise.resolve().then(() => this.d.autoExit?.({ incidentId: st.id, watchId: w.id }) ?? { status: 'manual' as const, reason: 'auto-exit is not wired' })
      .catch(() => ({ status: 'manual' as const, reason: 'internal_error' }));
    const t = this.timer(AUTO_EXIT_RING_BUDGET_MS);
    const r = await Promise.race([hook, t.promise.then(() => 'timeout' as const)]);
    t.cancel();
    if (r === 'timeout') {
      await manual(AUTO_EXIT_IN_PROGRESS.statusText, AUTO_EXIT_IN_PROGRESS.tts, 'in_progress');
      const follow = hook.then(async (late) => {
        if (late.status !== 'executed') return; // manual after the ring: nothing more to say
        w.status = 'EXECUTED';
        await updateAlarm(nd, st.id, executed(late));
      }).catch((e: Error | null) => this.d.log?.warn({ errName: e?.name }, 'auto-exit follow-up failed')).finally(() => this.pending.delete(follow));
      this.pending.add(follow);
      return;
    }
    if (r.status === 'executed') { w.status = 'EXECUTED'; await raiseAlarm(nd, st.id, executed(r), { claimed: true }); return; } // the keeper already finished the watch: no live() check
    if (!(await this.live(w))) return;
    await manual(`Auto-exit did not run: ${r.reason}. Exit manually`, 'Auto exit did not run. Exit manually.', 'did_not_run');
  }
}
