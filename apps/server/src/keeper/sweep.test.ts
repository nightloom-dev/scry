import { randomBytes } from 'node:crypto';
import { generateKeyPairSigner } from '@solana/kit';
import { address } from '@solana/kit';
import { eq } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { devices, executions, incidents, installs, watches } from '../db/schema.js';
import { autoExitStatusText, type AutoExit } from '../detector/detector.js';
import { guardPda } from '../guard/ix.js';
import { raiseAlarm, updateAlarm } from '../incidents/notifier.js';
import { createTestDb } from '../testdb.js';
import { CgClient, CreditGovernor } from '../cg/client.js';
import { composeWorker } from '../worker/compose.js';
import { createKeeper } from './keeper.js';
import { withRetry } from './retry.js';
import { KEEPER_SENT_SWEEP_AFTER_MS, KEEPER_SENT_SWEEP_BATCH, sweepSent } from './sweep.js';
import { fakeRpc, idl, MINT, OWNER, POOL, PROGRAM, type Fake } from './testkit.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;

describe.skipIf(!DB)('sent-execution sweep (Postgres, fake RPC)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase;
  let signer: Awaited<ReturnType<typeof generateKeyPairSigner>>;
  const pushes: Record<string, string>[] = [];
  const send = async (_t: string, data: Record<string, string>) => { pushes.push(data); };
  beforeEach(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); signer = await generateKeyPairSigner(); pushes.length = 0; });
  afterEach(async () => { await tdb.drop(); });

  /** A call that gave up after the send: the row stays `sent`, the ring went out as "manual", the audit row is `ageS` seconds old. */
  const stuck = async (f: Fake, ageS: number) => {
    const wallet = `W${randomBytes(4).toString('hex')}`, token = `t${randomBytes(4).toString('hex')}`;
    await db.insert(installs).values({ installToken: token, wallet });
    await db.insert(devices).values({ installToken: token, fcmToken: `fcm-${token}` });
    const [w] = await db.insert(watches).values({ wallet, mint: MINT, pool: POOL, dex: 'damm_v2', cluster: 'devnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED', guardPda: await guardPda(PROGRAM, address(OWNER), address(MINT)), stageB: true }).returning();
    const [inc] = await db.insert(incidents).values({ watchId: w!.id, level: '3', signals: {}, headline: {}, callStatus: 'pending' }).returning(); // open
    f.confirmFrom = Infinity;
    const keeper = createKeeper({ db, rpc: () => f.rpc, idl, signer, sleep: async () => {}, confirmWaitMs: 0, log: { warn: () => {} } });
    expect(await keeper.autoExit({ incidentId: inc!.id, watchId: w!.id })).toEqual({ status: 'manual', reason: 'confirmation_timeout' });
    await raiseAlarm({ db, send }, inc!.id, { level: 3, symbol: 'SYNTH', drill: false, reason: 'LP -50% in 10 s', statusText: 'Auto-exit did not run: confirmation_timeout. Exit manually', tts: 'SYNTH: liquidity minus 50 percent. Auto exit did not run. Exit manually.' });
    await tdb.pg`update audit_log set ts = now() - ${`${ageS} seconds`}::interval where action = 'keeper.send' and data->>'signature' = ${f.sends.at(-1)!}`;
    pushes.length = 0;
    const calls: string[] = [];
    const autoExit: AutoExit = (a) => { calls.push(a.incidentId); return keeper.autoExit(a); };
    return { w: w!, incidentId: inc!.id, calls, autoExit, reconcile: keeper.reconcile, keeper, rows: () => db.select().from(executions).where(eq(executions.watchId, w!.id)) };
  };
  const sweep = (s: { autoExit: AutoExit; reconcile: AutoExit }) => sweepSent({ db, autoExit: s.autoExit, reconcile: s.reconcile, send });
  const status = async (id: string) => (await db.select().from(watches).where(eq(watches.id, id)))[0]!.status;
  const txEvents = (id: string) => tdb.pg`select data from incident_events where incident_id = ${id} and kind = 'tx'`;

  it('a sent row left by a crash that did land is completed: watch EXECUTED, incident linked, one tx event, no second send, the alarm update once; a second pass changes nothing', async () => {
    const f = fakeRpc();
    const s = await stuck(f, 90);
    f.confirmFrom = 0; // the transaction landed meanwhile
    expect(await sweep(s)).toBe(1);
    expect(f.sends).toHaveLength(1);
    expect(await status(s.w.id)).toBe('EXECUTED');
    const [row] = await s.rows();
    expect(row).toMatchObject({ status: 'confirmed', signature: f.sends[0] });
    expect((await db.select().from(incidents).where(eq(incidents.id, s.incidentId)))[0]!.executionId).toBe(row!.id);
    expect(await txEvents(s.incidentId)).toHaveLength(1);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ type: 'alarm', status: 'auto_executed', signature: f.sends[0], tts: 'SYNTH: liquidity minus 50 percent. Auto exit executed.' });
    // the stored push of the last call is the updated one
    expect((await tdb.pg`select data->'push'->>'status' as s from incident_events where incident_id = ${s.incidentId} and data ? 'push'`)[0]!.s).toBe('auto_executed');
    expect(await sweep(s)).toBe(0);
    expect(pushes).toHaveLength(1);
    expect(await txEvents(s.incidentId)).toHaveLength(1);
    expect(f.sends).toHaveLength(1);
  });

  it('a transaction that never landed stays manual: row sent, watch ARMED, incident open with its manual ring, nothing pushed; after the blockhash expired the keeper policy runs once', async () => {
    const f = fakeRpc();
    const s = await stuck(f, 90);
    expect(await sweep(s)).toBe(1);
    expect(await sweep(s)).toBe(1); // still pending: asked again, never re-sent
    expect(f.sends).toHaveLength(1);
    expect((await s.rows()).map((r) => r.status)).toEqual(['sent']);
    expect(await status(s.w.id)).toBe('ARMED');
    expect((await db.select().from(incidents).where(eq(incidents.id, s.incidentId)))[0]).toMatchObject({ resolvedAt: null, executionId: null });
    expect(await txEvents(s.incidentId)).toHaveLength(0);
    expect(pushes).toHaveLength(0);
    f.blockHeight = 101n; // past lastValidBlockHeight: the first transaction can never land
    f.confirmFrom = 1; // the fresh one does
    expect(await sweep(s)).toBe(1);
    expect((await s.rows()).map((r) => r.status).sort()).toEqual(['confirmed', 'failed']);
    expect(f.sends).toHaveLength(2);
    expect(pushes).toHaveLength(1);
    expect(await sweep(s)).toBe(0);
  });

  it('the incident is closed exactly once and the auto_executed push goes out once, whether the sweep (autoExit) or the reconcile path confirms it', async () => {
    for (const age of [90, 700]) { // 90 s: the sweep re-asks autoExit; 700 s: only reconcile
      const f = fakeRpc();
      const s = await stuck(f, age);
      f.confirmFrom = 0;
      expect(await sweep(s)).toBe(1);
      const closed = (await db.select().from(incidents).where(eq(incidents.id, s.incidentId)))[0]!;
      expect(closed.executionId).not.toBeNull();
      expect(closed.resolvedAt).not.toBeNull();
      expect(pushes.filter((p) => p.status === 'auto_executed')).toHaveLength(1);
      expect(await sweep(s)).toBe(0);
      await s.keeper.autoExit({ incidentId: s.incidentId, watchId: s.w.id }); // a late detector-path call on the same execution
      const again = (await db.select().from(incidents).where(eq(incidents.id, s.incidentId)))[0]!;
      expect(again.resolvedAt).toEqual(closed.resolvedAt); // closed once, not rewritten
      expect(await txEvents(s.incidentId)).toHaveLength(1);
      expect(pushes.filter((p) => p.status === 'auto_executed')).toHaveLength(1);
      pushes.length = 0;
    }
  });

  it('a fresh sent row (younger than the confirmation wait) is not touched', async () => {
    const f = fakeRpc();
    const s = await stuck(f, 1);
    f.confirmFrom = 0;
    expect(await sweep(s)).toBe(0);
    expect(s.calls).toEqual([]);
    expect((await s.rows()).map((r) => r.status)).toEqual(['sent']);
    expect(pushes).toHaveLength(0);
  });

  it('a pass handles at most the batch, oldest first', async () => {
    const f = fakeRpc();
    const s = await stuck(f, 90);
    const many = Array.from({ length: KEEPER_SENT_SWEEP_BATCH + 1 }, () => ({ watchId: s.w.id, incidentId: s.incidentId, stage: 'A', signature: `sig-${randomBytes(6).toString('hex')}`, status: 'sent' }));
    await db.insert(executions).values(many);
    for (const [i, m] of many.entries()) await tdb.pg`insert into audit_log (action, data, ts) values ('keeper.send', ${JSON.stringify({ signature: m.signature })}::jsonb, now() - ${`${100 + i} seconds`}::interval)`;
    const seen: string[] = [];
    expect(await sweepSent({ db, autoExit: async (a) => { seen.push(a.incidentId); return { status: 'manual', reason: 'execution_pending' }; }, reconcile: async () => ({ status: 'manual', reason: 'x' }), send })).toBe(KEEPER_SENT_SWEEP_BATCH);
    expect(seen).toHaveLength(KEEPER_SENT_SWEEP_BATCH);
  });

  it('the age cutoff covers the live call: confirm wait, finalize and a margin (about a minute)', () => {
    expect(KEEPER_SENT_SWEEP_AFTER_MS).toBeGreaterThan(55_000);
    expect(KEEPER_SENT_SWEEP_AFTER_MS).toBeLessThan(65_000);
  });

  it('a row older than 10 minutes is only reconciled: landed is finalized, expired is failed and never sent again, the alarm says it did not run once', async () => {
    const f = fakeRpc();
    const s = await stuck(f, 700);
    f.blockHeight = 101n; // the blockhash expired, the Guard is still armed: the exit policy WOULD send again
    expect(await sweep(s)).toBe(1);
    expect(f.sends).toHaveLength(1);
    expect((await s.rows()).map((r) => r.status)).toEqual(['failed']);
    expect(await status(s.w.id)).toBe('ARMED');
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ status: 'manual_needed', statusText: 'Auto-exit did not run: execution_not_landed. Exit manually' });
    expect(await sweep(s)).toBe(0);
    expect(pushes).toHaveLength(1);
    const g = fakeRpc();
    const t = await stuck(g, 700);
    g.confirmFrom = 0;
    expect(await sweep(t)).toBe(1);
    expect(await status(t.w.id)).toBe('EXECUTED');
  });

  it('failed and the re-run policy answers manual: the alarm stops saying "in progress", once per execution', async () => {
    const f = fakeRpc();
    const s = await stuck(f, 90);
    f.blockHeight = 101n;
    await db.update(watches).set({ mode: 'call_only' }).where(eq(watches.id, s.w.id)); // the policy now answers watch_not_auto
    expect(await sweep(s)).toBe(1);
    expect(f.sends).toHaveLength(1);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ status: 'manual_needed', statusText: 'Auto-exit did not run: watch_not_auto. Exit manually' });
    expect(await sweep(s)).toBe(0); // a second pass: nothing left, nothing pushed
    expect(pushes).toHaveLength(1);
  });

  it('25 pairs of the sweep and a live retried call finalizing together: exactly one tx event and one auto_executed push each', async () => {
    for (let i = 0; i < 25; i++) {
      const f = fakeRpc();
      const s = await stuck(f, 90);
      f.confirmFrom = 0; // the sale lands while both are polling
      const live = withRetry(s.keeper.autoExit, { sleep: async () => {} });
      const liveRun = live({ incidentId: s.incidentId, watchId: s.w.id }).then(async (r) => {
        if (r.status === 'executed') await updateAlarm({ db, send }, s.incidentId, { level: 3, symbol: 'SYNTH', drill: false, reason: 'r', signature: r.signature, statusText: autoExitStatusText(r), tts: 'SYNTH: x. Auto exit executed.' });
      });
      await Promise.all([sweep(s), liveRun]);
      expect(f.sends).toHaveLength(1);
      expect(await txEvents(s.incidentId)).toHaveLength(1);
      expect(pushes.filter((p) => p.status === 'auto_executed')).toHaveLength(1);
      expect(await status(s.w.id)).toBe('EXECUTED');
    }
  }, 60_000); // 25 rounds of database work; the 5 s default is too tight under load

  it('worker job: ticks never overlap and each waiting row is polled once per pass', async () => {
    const f = fakeRpc();
    const a = await stuck(f, 90), b = await stuck(f, 90);
    let polls = 0;
    const slow = { ...f.rpc, getSignatureStatuses: (...x: unknown[]) => { polls++; const c = (f.rpc.getSignatureStatuses as (...y: unknown[]) => { send(): Promise<unknown> })(...x); return { send: async () => { await new Promise((r) => setTimeout(r, 60)); return c.send(); } }; } };
    const cg = new CgClient({ apiKey: undefined, cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(1000) });
    const worker = composeWorker({ db, redis: { set: (async () => 'OK') as never }, cg, rpc: () => slow as never, idl, signer, send, log: { warn: () => {} } });
    const t0 = Date.now();
    worker.jobs.sentSweep(); worker.jobs.sentSweep(); worker.jobs.sentSweep(); // the later ticks arrive while the first pass runs
    await new Promise((r) => setTimeout(r, 700));
    expect(polls).toBe(2); // two rows, one poll each, one pass: the other ticks were skipped
    expect(Date.now() - t0).toBeLessThan(1500); // a pass costs about rows x (RPC time x calls per row): here 2 x 60 ms plus the database
    worker.jobs.sentSweep(); // the pass is over: the next tick works again
    await new Promise((r) => setTimeout(r, 400));
    expect(polls).toBe(4);
    expect(f.sends).toHaveLength(2);
    expect([a, b].length).toBe(2);
  });
});
