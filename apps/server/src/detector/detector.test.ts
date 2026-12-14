import { AlarmPush } from '@scry/shared';
import { eq, sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { devices, incidentEvents, incidents, installs, watches } from '../db/schema.js';
import { createTestDb } from '../testdb.js';
import { Detector, autoExitStatusText, didNotRunText, objectKey, type AutoExit, type AutoExitResult, type WatchRow } from './detector.js';
import { Metrics } from './metrics.js';
import { loadPack, replayPack } from './replay.js';
import { MAX_REPEATS, MISSED_CALL_MS, REPEAT_AFTER_MS, sweepMissed, sweepRepeats } from '../incidents/notifier.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const PACK = fileURLToPath(new URL('./fixtures/synthetic-crash', import.meta.url));
const WALLET = '11111111111111111111111111111112';
const MINT = 'ScrySynth1111111111111111111111111111111111';
const SIG = '5'.repeat(88);
const EXECUTED: AutoExitResult = { status: 'executed', stage: 'A', signature: SIG, executionId: '00000000-0000-4000-8000-000000000001', amountOut: null, latencyMs: 1400, savedUsdEst: 16 };
const deferred = <T,>() => { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };

describe.skipIf(!DB)('detector (Postgres): replay, dedupe, ring budget, restart', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase;
  const sent: Record<string, string>[] = [];
  const send = async (_t: string, data: Record<string, string>) => { sent.push(data); };
  let n = 0;

  beforeAll(async () => {
    tdb = await createTestDb(DB!); db = drizzle(tdb.pg);
    await db.insert(installs).values({ installToken: 'inst', wallet: WALLET });
    await db.insert(devices).values({ installToken: 'inst', fcmToken: 'fcm-1' });
  });
  afterAll(async () => { await tdb.drop(); });

  const watch = async (o: Partial<typeof watches.$inferInsert> = {}): Promise<WatchRow> => {
    const L = 'abcdefghijkmnopqrstuvwxyz';
    const mint = o.mint ?? `${MINT.slice(0, 40)}${L[n % 25]}${L[Math.floor(n++ / 25)]}`;
    const [w] = await db.insert(watches).values({ wallet: WALLET, mint, pool: 'P', dex: 'other', cluster: 'mainnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED', protectedAmount: 1000n, ...o }).returning();
    return { id: w!.id, wallet: WALLET, mint, pool: 'P', cluster: 'mainnet', dex: w!.dex, mode: w!.mode, sensitivity: w!.sensitivity, status: w!.status, protectedAmount: 1000n, symbol: 'SYNTH', drill: false };
  };
  /** A detector with a clock that follows the events and a timer the test fires by hand. */
  const setup = (autoExit?: AutoExit) => {
    let clock = 0; const metrics = new Metrics(); const warns: unknown[] = [];
    const timers: { ms: number; fire: () => void; cancelled: boolean }[] = [];
    const timer = (ms: number) => { let fire!: () => void; const promise = new Promise<void>((r) => { fire = r; }); const t = { ms, fire, cancelled: false }; timers.push(t); return { promise, cancel: () => { t.cancelled = true; } }; };
    const d = new Detector({ db, send, autoExit, metrics, timer, now: () => clock, log: { warn: (o, m) => { if (m === 'auto-exit did not run') warns.push(o); else throw new Error(JSON.stringify(o)); } } });
    const feed = (ev: Parameters<Detector['ingest']>[0]) => { clock = Math.max(clock, ev.at); return d.ingest(ev); };
    return { d, metrics, feed, timers, warns };
  };
  const removal = (object: string, at: number, slot: number, frac: number) => ({ type: 'reserve' as const, object, at, slot, base: 1000 * (1 - frac), quote: 1000 * (1 - frac) });
  const rows = (id: string) => db.select().from(incidents).where(eq(incidents.watchId, id));
  const events = async (id: string) => db.select().from(incidentEvents).where(eq(incidentEvents.incidentId, id));
  const crash = async (f: ReturnType<typeof setup>['feed'], o: string, at = 10_000, slot = 1) => { await f({ type: 'reserve', object: o, at: at - 10_000, slot, base: 1000, quote: 1000 }); await f(removal(o, at, slot + 1, 0.5)); };

  it('replay of the synthetic pack: L3, auto-exit called once, one call with tts, no detector writes of keeper rows', async () => {
    const w = await watch({ mint: MINT });
    const pack = loadPack(PACK);
    const calls: { incidentId: string; watchId: string }[] = [];
    const { d, metrics, feed } = setup(async (a) => { calls.push(a); return EXECUTED; });
    const object = objectKey('mainnet', MINT);
    d.setWatches([w]); d.setInsiderData(object, pack.meta);
    sent.length = 0;
    const report = await replayPack(pack, object, feed);
    expect(report.fired.filter((f) => f.level === 3).map((f) => f.id)).toEqual(expect.arrayContaining(['S1', 'S3', 'S5']));
    expect(calls).toHaveLength(1);
    const [inc] = await rows(w.id);
    expect(await rows(w.id)).toHaveLength(1);
    expect(inc).toMatchObject({ level: '3', executionId: null, savedUsdEst: null, callStatus: 'pending' }); // the keeper writes those
    expect(inc!.lastRingAt).not.toBeNull();
    expect((inc!.signals as { codes: string[] }).codes).toEqual(expect.arrayContaining(['S1', 'S3', 'S5']));
    const alarms = sent.filter((x) => x.type === 'alarm');
    expect(alarms).toHaveLength(1); // earlier lower-level signals may have sent notices before the ring
    const alarm = AlarmPush.parse(alarms[0]);
    expect(alarm).toMatchObject({ level: '3', status: 'auto_executed', signature: SIG, symbol: 'SYNTH' });
    expect(alarm.tts.length).toBeGreaterThan(10);
    expect(alarm.statusText).toBe('Auto-exit executed in 1.4 s · saved $16');
    const kinds = (await events(inc!.id)).map((e) => e.kind);
    expect(kinds).toContain('call'); expect(kinds).not.toContain('tx');
    expect(metrics.samples('detector_event_to_decision_ms').length).toBeGreaterThan(0);
  });

  it('S3 headline keeps the contract params {k, n, usd, ago}', async () => {
    const w = await watch();
    const { d, feed } = setup();
    const o = objectKey('mainnet', w.mint);
    d.setWatches([w]); d.setInsiderData(o, { insiders: { A: 'dev', B: 'holder' }, supply: 1000 });
    await feed({ type: 'trade', sig: 'sg1', object: o, at: 1000, side: 'sell', wallet: 'A', amount: 30, usd: 12 });
    expect((await rows(w.id))[0]!.headline).toEqual({ key: 'headline.insiders_exiting', params: { k: 1, n: 2, usd: 12, ago: 0 } });
  });

  describe('ring budget (AUTO_EXIT_RING_BUDGET_MS)', () => {
    const run = async (hook: AutoExit) => {
      const w = await watch(); const s = setup(hook); const o = objectKey('mainnet', w.mint);
      s.d.setWatches([w]); sent.length = 0;
      return { ...s, w, o };
    };
    it('executed in time: one alarm, auto_executed', async () => {
      const { feed, o, timers } = await run(async () => EXECUTED);
      await crash(feed, o);
      expect(sent.map((x) => AlarmPush.parse(x).status)).toEqual(['auto_executed']);
      expect(timers.every((t) => t.cancelled)).toBe(true);
    });
    it('executed in time with the position numbers: the alarm says what was sold for what (the symbol of the watch is passed)', async () => {
      const { feed, o } = await run(async () => ({ ...EXECUTED, amountIn: 1_234_000_000n, amountOut: 110_000_000n, tokenDecimals: 6, quoteIsWsol: true }));
      await crash(feed, o);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.statusText).toBe('Sold 1,234 SYNTH → 0.11 SOL in 1.4 s · saved $16');
    });
    it('manual in time: manual_needed with the reason', async () => {
      const { feed, o, warns } = await run(async () => ({ status: 'manual', reason: 'below floor' }));
      await crash(feed, o);
      expect(warns).toEqual([expect.objectContaining({ reason: 'below floor' })]); // the raw code stays in the log
      expect(sent).toHaveLength(1);
      expect(AlarmPush.parse(sent[0])).toMatchObject({ status: 'manual_needed' });
      expect(sent[0]!.statusText).toBe('Auto-exit did not run: it could not complete. Exit manually'); // unknown code: neutral text, never the raw reason
    });
    it('a rejecting hook is manual / internal_error', async () => {
      const { feed, o } = await run(async () => { throw new Error('boom'); });
      await crash(feed, o);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.statusText).toBe('Auto-exit did not run: an internal error stopped it. Exit manually');
    });
    it('no result in time: ring manual_needed ("in progress"), then one auto_executed follow-up; the stored alarm is updated', async () => {
      const late = deferred<AutoExitResult>();
      const { d, feed, o, timers, w } = await run(() => late.promise);
      const p = crash(feed, o);
      await vi.waitFor(() => expect(timers.length).toBe(1));
      expect(timers[0]!.ms).toBe(4000);
      timers[0]!.fire();
      await p;
      expect(sent).toHaveLength(1);
      expect(AlarmPush.parse(sent[0])).toMatchObject({ status: 'manual_needed' });
      expect(sent[0]!.statusText).toMatch(/in progress/);
      expect(sent[0]!.statusText).not.toMatch(/did not run/);
      late.resolve(EXECUTED);
      await d.idle();
      expect(sent).toHaveLength(2);
      expect(AlarmPush.parse(sent[1])).toMatchObject({ status: 'auto_executed', signature: SIG, incidentId: sent[0]!.incidentId });
      const call = (await events(sent[0]!.incidentId!)).filter((e) => e.kind === 'call');
      expect(call).toHaveLength(1);
      expect((call[0]!.data as { push: { status: string } }).push.status).toBe('auto_executed');
      expect((await rows(w.id))[0]!.ringCount).toBe(1); // no second ring
    });
    it('no result in time, then manual: nothing more is sent', async () => {
      const late = deferred<AutoExitResult>();
      const { d, feed, o, timers } = await run(() => late.promise);
      const p = crash(feed, o);
      await vi.waitFor(() => expect(timers.length).toBe(1));
      timers[0]!.fire(); await p;
      late.resolve({ status: 'manual', reason: 'x' });
      await d.idle();
      expect(sent).toHaveLength(1);
    });
  });

  it('heads-up sends one notice, the same level and reason sends nothing; L3 then rings once', async () => {
    const w = await watch({ sensitivity: 'normal' });
    let exits = 0;
    const { d, feed } = setup(async () => { exits++; return { status: 'manual', reason: 'test' }; });
    const o = objectKey('mainnet', w.mint);
    d.setWatches([w]); sent.length = 0;
    await feed({ type: 'reserve', object: o, at: 0, slot: 1, base: 1000, quote: 1000 });
    await feed(removal(o, 10_000, 2, 0.2)); // S1 L2 -> heads-up
    await feed(removal(o, 11_000, 3, 0.21)); // same level: suppressed
    expect(sent.map((x) => x.type)).toEqual(['notice']);
    expect(await rows(w.id)).toHaveLength(1);
    expect((await rows(w.id))[0]).toMatchObject({ level: '2', lastRingAt: null });
    expect(exits).toBe(0);
    await feed(removal(o, 12_000, 4, 0.5)); // L3 joins the open incident: call + auto-exit attempt
    const [inc] = await rows(w.id);
    expect(await rows(w.id)).toHaveLength(1);
    expect(inc).toMatchObject({ level: '3', callStatus: 'pending' });
    expect(exits).toBe(1);
    expect(sent.map((x) => x.type)).toEqual(['notice', 'alarm']);
    expect(AlarmPush.parse(sent[1])).toMatchObject({ status: 'manual_needed', level: '3' });
    expect((await events(inc!.id)).filter((e) => e.kind === 'signal')).toHaveLength(2);
  });

  it('no hook injected: manual call; call_only never auto-exits; pin never rings (a notice without exit); a quiet L1 stays in the bubble', async () => {
    const hook: AutoExit = async () => { throw new Error('must not be called'); };
    const run = async (o: Partial<typeof watches.$inferInsert>, autoExit?: AutoExit) => {
      const w = await watch(o); const { d, feed } = setup(autoExit); const obj = objectKey('mainnet', w.mint);
      d.setWatches([w]); sent.length = 0;
      await crash(feed, obj);
      return (await rows(w.id))[0]!;
    };
    await run({ mode: 'auto' });
    expect(AlarmPush.parse(sent[0]).status).toBe('manual_needed');
    expect((await run({ mode: 'call_only', status: 'CALL_ONLY' }, hook)).lastRingAt).not.toBeNull();
    sent.length = 0;
    expect((await run({ mode: 'pin', status: 'CALL_ONLY' }, hook)).lastRingAt).toBeNull();
    expect(sent.map((x) => [x.type, x.exit])).toEqual([['notice', '0']]);
    sent.length = 0;
    const w = await watch({ sensitivity: 'quiet', mode: 'pin', status: 'CALL_ONLY' });
    const { d, feed } = setup(); const o = objectKey('mainnet', w.mint);
    d.setWatches([w]); d.setInsiderData(o, { topHolders: { H: 1000 } });
    await feed({ type: 'trade', sig: 'sg1', object: o, at: 1000, side: 'sell', wallet: 'H', amount: 300, usd: 1 }); // S6 L1
    expect((await rows(w.id))[0]).toMatchObject({ level: '1' });
    expect(sent).toHaveLength(0);
  });

  it('a watch cancelled or executed in the meantime does not ring', async () => {
    const w = await watch();
    const { d, feed } = setup(async () => { throw new Error('must not be called'); });
    const o = objectKey('mainnet', w.mint);
    d.setWatches([w]); sent.length = 0;
    await db.update(watches).set({ status: 'CANCELLED' }).where(eq(watches.id, w.id));
    await crash(feed, o);
    expect(await rows(w.id)).toHaveLength(0); // a finished watch gets no incident at all
    expect(sent).toHaveLength(0);
  });

  it('restart: the open incident is found again and the same (watch, signal) does not ring twice', async () => {
    const w = await watch({ mode: 'call_only', status: 'CALL_ONLY' });
    const o = objectKey('mainnet', w.mint);
    const first = setup(); first.d.setWatches([w]); sent.length = 0;
    await crash(first.feed, o);
    expect(sent).toHaveLength(1);
    const [inc] = await rows(w.id);
    const second = setup(); second.d.setWatches([w]); // a new process: no memory
    await second.feed({ type: 'reserve', object: o, at: 20_000, slot: 1, base: 1000, quote: 1000 });
    await second.feed(removal(o, 30_000, 2, 0.5)); // 20 s later, same signal
    expect(await rows(w.id)).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect((await rows(w.id))[0]).toMatchObject({ id: inc!.id, ringCount: 1 });
    expect((await events(inc!.id)).filter((e) => e.kind === 'signal')).toHaveLength(1);
  });

  it('only one incident is open per watch (partial unique index); an idle one is never resolved by the detector: a later signal joins it', async () => {
    const w = await watch({ mode: 'call_only', status: 'CALL_ONLY' });
    const o = objectKey('mainnet', w.mint);
    await expect(db.insert(incidents).values([
      { watchId: w.id, level: '1', signals: { codes: [], symbol: null, drill: false }, headline: {}, callStatus: 'pending' },
      { watchId: w.id, level: '1', signals: { codes: [], symbol: null, drill: false }, headline: {}, callStatus: 'pending' },
    ])).rejects.toThrow();
    await db.delete(incidents).where(eq(incidents.watchId, w.id));
    const { d, feed } = setup(); d.setWatches([w]);
    await crash(feed, o);
    await feed({ type: 'reserve', object: o, at: 10_000 + 11 * 60_000, slot: 10, base: 250, quote: 250 }); // 11 min later: another 50% off
    const all = await rows(w.id);
    expect(all).toHaveLength(1);
    expect(all[0]!.resolvedAt).toBeNull();
    expect((await events(all[0]!.id)).filter((e) => e.kind === 'signal')).toHaveLength(2);
  });

  it('two detectors racing for one watch: one incident, one push, one hook call', async () => {
    const w = await watch();
    const o = objectKey('mainnet', w.mint);
    let calls = 0;
    const hook: AutoExit = async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return { status: 'manual', reason: 'test' }; };
    const a = setup(hook), b = setup(hook); a.d.setWatches([w]); b.d.setWatches([w]); sent.length = 0;
    await Promise.all([crash(a.feed, o), crash(b.feed, o)]);
    expect(await rows(w.id)).toHaveLength(1);
    expect(calls).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it('a row resolved by someone else gets no signal and no ring: the signal opens a new incident only after the old one is resolved', async () => {
    const w = await watch({ mode: 'call_only', status: 'CALL_ONLY' });
    const o = objectKey('mainnet', w.mint);
    const { d, feed } = setup(); d.setWatches([w]); sent.length = 0;
    await feed({ type: 'reserve', object: o, at: 0, slot: 1, base: 1000, quote: 1000 });
    await feed(removal(o, 10_000, 2, 0.2)); // S1 L2 (call_only: call)
    const [first] = await rows(w.id);
    await db.update(incidents).set({ resolvedAt: new Date() }).where(eq(incidents.id, first!.id));
    const before = sent.length, ev = (await events(first!.id)).length;
    await feed(removal(o, 20_000, 3, 0.6)); // escalation after the row was resolved elsewhere
    expect((await events(first!.id)).length).toBe(ev); // the resolved row got nothing
    expect((await rows(w.id)).filter((r) => r.resolvedAt === null)).toHaveLength(1);
    expect(sent.length).toBe(before + 1); // the new incident rings once
  });

  it('migration 0004 resolves duplicate open incidents (keeps the newest) before the unique index', async () => {
    const w = await watch();
    await db.execute(sql`drop index incidents_open_watch_uq`);
    try {
      const mk = (t: string) => ({ watchId: w.id, level: '1', signals: { codes: [], symbol: null, drill: false }, headline: {}, callStatus: 'pending', startedAt: new Date(t) });
      await db.insert(incidents).values([mk('2026-12-01T00:00:00Z'), mk('2026-12-02T00:00:00Z'), mk('2026-12-03T00:00:00Z')]);
      const stmt = readFileSync(fileURLToPath(new URL('../../drizzle/0004_chunky_proteus.sql', import.meta.url)), 'utf8').split('--> statement-breakpoint').find((x) => x.includes('UPDATE "incidents"'))!;
      await db.execute(sql.raw(stmt));
      const open = (await rows(w.id)).filter((r) => r.resolvedAt === null);
      expect(open).toHaveLength(1);
      expect(open[0]!.startedAt.toISOString()).toBe('2026-12-03T00:00:00.000Z');
    } finally {
      await db.delete(incidents).where(eq(incidents.watchId, w.id));
      await db.execute(sql.raw('CREATE UNIQUE INDEX "incidents_open_watch_uq" ON "incidents" USING btree ("watch_id") WHERE "incidents"."resolved_at" is null'));
    }
  });

  describe('the alarm belongs to the signal that fired now', () => {
    const DAY2 = 2 * 24 * 3_600_000;
    const manual = (n: { calls: number }): AutoExit => async () => { n.calls++; return { status: 'manual', reason: 'test' }; };
    /** A 50% crash (L3), then `v` (both reserves) two days later: the reference of the second removal is 500. */
    const later = async (feed: ReturnType<typeof setup>['feed'], o: string, v: number, slot = 10) => {
      await feed({ type: 'reserve', object: o, at: DAY2, slot, base: 500, quote: 500 });
      await feed({ type: 'reserve', object: o, at: DAY2 + 1000, slot: slot + 1, base: v, quote: v });
    };

    it('(a) an old L3 call (keeper manual), two days later S1 L2 at normal sensitivity: no push, no hook call, the signal is on the timeline', async () => {
      const w = await watch(); const o = objectKey('mainnet', w.mint); const n = { calls: 0 };
      const { d, feed } = setup(manual(n)); d.setWatches([w]); sent.length = 0;
      await crash(feed, o);
      expect([sent.length, n.calls]).toEqual([1, 1]);
      await later(feed, o, 440); // 12% off: S1 L2, a heads-up: the old incident was closed by the silence, the new one gets a notice, no call
      expect([sent.map((x) => x.type), n.calls]).toEqual([['alarm', 'notice'], 1]);
      const all = await rows(w.id); // two days of quiet closed the old call: the heads-up is a NEW incident
      expect(all.map((r) => [r.level, r.resolvedAt !== null]).sort()).toEqual([['2', false], ['3', true]]);
      const inc = all.find((r) => r.level === '2')!;
      expect((await events(inc.id)).filter((e) => e.kind === 'signal')).toHaveLength(1);
    });

    it('(b) the same start, two days later an L3 signal: one call with the new signal reason and one more hook call', async () => {
      const w = await watch(); const o = objectKey('mainnet', w.mint); const n = { calls: 0 };
      const { d, feed } = setup(manual(n)); d.setWatches([w]); sent.length = 0;
      await crash(feed, o);
      await later(feed, o, 200); // 60% off
      expect([sent.length, n.calls]).toEqual([2, 2]);
      expect(AlarmPush.parse(sent[1])).toMatchObject({ level: '3' });
      expect(sent[1]!.reason).toContain('60');
      expect(sent[0]!.reason).not.toContain('60');
    });

    it('(c) call_only: an old L3 then a later L2 at normal sensitivity does not ring', async () => {
      const w = await watch({ mode: 'call_only', status: 'CALL_ONLY' }); const o = objectKey('mainnet', w.mint);
      const { d, feed } = setup(); d.setWatches([w]); sent.length = 0;
      await crash(feed, o);
      await later(feed, o, 440);
      expect(sent.map((x) => x.type)).toEqual(['alarm', 'notice']); // a notice for the new incident, no second ring
    });

    it('(d) after a restart (new Detector, same database) a new L2 signal at combat sensitivity rings with level 2 and its own reason, no auto-exit', async () => {
      const w = await watch({ sensitivity: 'combat' }); const o = objectKey('mainnet', w.mint); const n = { calls: 0 };
      const first = setup(manual(n)); first.d.setWatches([w]); sent.length = 0;
      await crash(first.feed, o);
      expect([sent.length, n.calls]).toEqual([1, 1]);
      const second = setup(manual(n)); second.d.setWatches([w]);
      await later(second.feed, o, 440);
      expect(sent).toHaveLength(2);
      expect(AlarmPush.parse(sent[1])).toMatchObject({ level: '2', status: 'manual_needed' });
      expect(sent[1]!.reason).toContain('12');
      expect(n.calls).toBe(1);
    });

    it('every claimed ring starts its own repeat count: an L2 call, an L3 call inside the window, then exactly MAX_REPEATS repeats', async () => {
      const w = await watch({ sensitivity: 'combat' }); const o = objectKey('mainnet', w.mint);
      const { d, feed } = setup(async () => ({ status: 'manual', reason: 'test' })); d.setWatches([w]); sent.length = 0;
      await feed({ type: 'reserve', object: o, at: 0, slot: 1, base: 1000, quote: 1000 });
      await feed(removal(o, 10_000, 2, 0.2)); // L2 call (combat)
      await feed(removal(o, 20_000, 3, 0.5)); // L3 call inside the dedupe window
      expect(sent).toHaveLength(2);
      const [inc] = await rows(w.id);
      let t = inc!.lastRingAt!.getTime();
      const calls = async () => (await events(inc!.id)).filter((e) => e.kind === 'call').length;
      const repeats: number[] = [];
      for (let i = 0; i < MAX_REPEATS + 1; i++) {
        await sweepMissed(db, new Date(t + MISSED_CALL_MS));
        t += REPEAT_AFTER_MS;
        const before = await calls();
        await sweepRepeats({ db, send }, new Date(t)); // other tests' incidents may repeat too: count this one's rings
        repeats.push((await calls()) - before);
      }
      expect(repeats).toEqual([1, 1, 0]);
    });
  });
});

describe('autoExitStatusText', () => {
  const full = { ...EXECUTED, amountIn: 1_234_000_000n, amountOut: 110_000_000n, tokenDecimals: 6, quoteIsWsol: true };
  it('prints the position numbers when everything is known', () => {
    expect(autoExitStatusText(full, 'DRILL')).toBe('Sold 1,234 DRILL → 0.11 SOL in 1.4 s · saved $16');
    expect(autoExitStatusText({ ...full, amountIn: 1_500_000n, amountOut: 400_000n, savedUsdEst: null }, 'DRILL')).toBe('Sold 1.5 DRILL → 0.0004 SOL in 1.4 s');
    expect(autoExitStatusText({ ...full, amountOut: 3_824_000_000n }, 'DRILL')).toBe('Sold 1,234 DRILL → 3.82 SOL in 1.4 s · saved $16');
  });
  it('falls back to the plain text when a number, the symbol, the decimals or the wSOL quote is unknown', () => {
    const plain = 'Auto-exit executed in 1.4 s · saved $16';
    expect(autoExitStatusText(full)).toBe(plain);
    expect(autoExitStatusText(full, '  ')).toBe(plain);
    expect(autoExitStatusText({ ...full, amountIn: null }, 'DRILL')).toBe(plain);
    expect(autoExitStatusText({ ...full, amountOut: null }, 'DRILL')).toBe(plain);
    expect(autoExitStatusText({ ...full, amountOut: 0n }, 'DRILL')).toBe(plain);
    expect(autoExitStatusText({ ...full, tokenDecimals: null }, 'DRILL')).toBe(plain);
    expect(autoExitStatusText({ ...full, quoteIsWsol: false }, 'DRILL')).toBe(plain);
    expect(autoExitStatusText(EXECUTED, 'DRILL')).toBe(plain);
  });
});

describe('didNotRunText', () => {
  it('maps known codes to a sentence and keeps the prefix the notifier recognises', () => {
    expect(didNotRunText('watch_not_armed')).toBe('Auto-exit did not run: Escape Hatch was not armed for this token. Exit manually');
    expect(didNotRunText('confirmation_timeout')).toBe('Auto-exit did not run: the sale was not confirmed in time. Exit manually');
    expect(didNotRunText('program_error_6002;program_error_6013')).toBe('Auto-exit did not run: the sale was rejected by the network. Exit manually');
    expect(didNotRunText('simulation_failed;program_error_6013')).toBe('Auto-exit did not run: the sale was rejected by the network. Exit manually');
    expect(didNotRunText('execution_not_landed')).toBe('Auto-exit did not run: the sale did not go through. Exit manually');
  });
  it('never shows an unknown raw code', () => {
    const t = didNotRunText('weird_code_42');
    expect(t).toBe('Auto-exit did not run: it could not complete. Exit manually');
    expect(t).not.toContain('weird_code_42');
    expect(didNotRunText('constructor')).toBe(t); // object members are not codes
  });
});
