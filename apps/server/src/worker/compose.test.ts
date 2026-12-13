import { AlarmPush } from '@scry/shared';
import { generateKeyPairSigner } from '@solana/kit';
import { eq, sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CgClient, CreditGovernor } from '../cg/client.js';
import { devices, executions, incidentEvents, incidents, installs, watches } from '../db/schema.js';
import { AUTO_EXIT_IN_PROGRESS } from '../detector/detector.js';
import { raiseAlarm } from '../incidents/notifier.js';
import { objectKey, type WatchRow } from '../detector/detector.js';
import { guardPda } from '../guard/ix.js';
import { fakeRpc, idl, MINT, OWNER, POOL, PROGRAM } from '../keeper/testkit.js';
import { createTestDb } from '../testdb.js';
import { address } from '@solana/kit';
import { composeWorker } from './compose.js';
import { HEARTBEAT_KEY } from './heartbeat.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const WALLET = '11111111111111111111111111111112';

describe.skipIf(!DB)('worker composition: real Detector + real keeper on the fake network (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase;
  const sent: Record<string, string>[] = [];
  const send = async (_t: string, data: Record<string, string>) => { sent.push(data); };
  const warns: string[] = [];
  const cg = new CgClient({ apiKey: undefined, cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(1000) });
  const redisSets: [string, string][] = [];
  const redis = { set: (async (k: string, v: string) => { redisSets.push([k, v]); return 'OK'; }) as never };

  beforeAll(async () => {
    tdb = await createTestDb(DB!); db = drizzle(tdb.pg);
    await db.insert(installs).values({ installToken: 'inst', wallet: WALLET });
    await db.insert(devices).values({ installToken: 'inst', fcmToken: 'fcm-1' });
  });
  afterAll(async () => { await tdb.drop(); });

  const armedWatch = async (): Promise<WatchRow> => {
    const guard = await guardPda(PROGRAM, address(OWNER), address(MINT));
    const [w] = await db.insert(watches).values({ wallet: WALLET, mint: MINT, pool: POOL, dex: 'damm_v2', cluster: 'mainnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED', protectedAmount: 1000n, guardPda: guard, stageB: true }).returning();
    return { id: w!.id, wallet: WALLET, mint: MINT, pool: POOL, cluster: 'mainnet', dex: 'damm_v2', mode: 'auto', sensitivity: 'normal', status: 'ARMED', protectedAmount: 1000n, symbol: 'SYNTH', drill: false };
  };
  const crash = async (w: ReturnType<typeof composeWorker>, o: string) => {
    let clock = 0;
    await w.detector.ingest({ type: 'reserve', object: o, at: clock, slot: 1, base: 1000, quote: 1000 });
    clock = 10_000;
    await w.detector.ingest({ type: 'reserve', object: o, at: clock, slot: 2, base: 500, quote: 500 });
    await w.detector.idle();
  };
  const compose = async (f: ReturnType<typeof fakeRpc>, signer: Awaited<ReturnType<typeof generateKeyPairSigner>> | null) =>
    composeWorker({ db, redis, cg, rpc: () => f.rpc, idl, signer, send, log: { warn: (_o, m) => warns.push(m) }, now: () => 10_000, keeperRetry: { sleep: async () => {} } });

  it('a level 3 signal reaches the real keeper: one send, the incident ends auto_executed, one tx event, one push', async () => {
    const w = await armedWatch();
    const f = fakeRpc({ stageB: true });
    const worker = await compose(f, await generateKeyPairSigner());
    worker.detector.setWatches([w]);
    sent.length = 0;
    await crash(worker, objectKey('mainnet', MINT));
    expect(f.sends).toHaveLength(1);
    const [inc] = await db.select().from(incidents).where(eq(incidents.watchId, w.id)); // opened by the detector
    expect(inc!.resolvedAt).not.toBeNull(); // closed by the keeper's finalize
    expect(inc).toMatchObject({ level: '3' });
    expect(inc!.executionId).not.toBeNull();
    expect(await db.select().from(executions).where(eq(executions.watchId, w.id))).toHaveLength(1);
    expect(await db.select().from(incidentEvents).where(sql`incident_id = ${inc!.id} and kind = 'tx'`)).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(AlarmPush.parse(sent[0])).toMatchObject({ level: '3', status: 'auto_executed', signature: f.sends[0] });
    expect((await db.select().from(watches).where(eq(watches.id, w.id)))[0]!.status).toBe('EXECUTED');
    expect(worker.metrics.samples('keeper_decision_to_confirm_ms').length).toBe(1);
  });

  it('no keeper key: the level 3 signal rings manual_needed and nothing is sent', async () => {
    const w = await armedWatch();
    const f = fakeRpc();
    const worker = await compose(f, null);
    worker.detector.setWatches([w]);
    sent.length = 0;
    await crash(worker, objectKey('mainnet', MINT));
    expect(f.sends).toHaveLength(0);
    expect(sent).toHaveLength(1);
    expect(AlarmPush.parse(sent[0])).toMatchObject({ level: '3', status: 'manual_needed' });
    expect(sent[0]!.statusText).toContain('keeper_not_configured');
  });

  it('a sweep pass running when leadership is lost: the row in flight is settled and its alarm update goes out once, the later rows are not touched', async () => {
    const f = fakeRpc();
    f.blockHeight = 101n; // past lastValidBlockHeight: the row ends `failed`
    const polled: string[] = [];
    const slow = { ...f.rpc, getSignatureStatuses: () => { polled.push('p'); return { send: async () => { await new Promise((r) => setTimeout(r, 150)); return { value: [null] }; } }; } };
    const wallet = '11111111111111111111111111111113';
    await db.insert(installs).values({ installToken: 'inst2', wallet });
    await db.insert(devices).values({ installToken: 'inst2', fcmToken: 'fcm-2' });
    const guard = await guardPda(PROGRAM, address(OWNER), address(MINT));
    const ids: { w: string; e: string }[] = [];
    for (let i = 0; i < 2; i++) {
      const [w] = await db.insert(watches).values({ wallet, mint: MINT, pool: POOL, dex: 'damm_v2', cluster: 'mainnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED', guardPda: guard, stageB: true }).returning();
      const [inc] = await db.insert(incidents).values({ watchId: w!.id, level: '3', signals: {}, headline: {}, callStatus: 'pending' }).returning();
      const [e] = await db.insert(executions).values({ watchId: w!.id, incidentId: inc!.id, stage: 'A', signature: `sig-lost-${i}`, status: 'sent' }).returning();
      await tdb.pg`insert into audit_log (action, data, ts) values ('keeper.send', ${JSON.stringify({ signature: e!.signature, lastValidBlockHeight: '100' })}::jsonb, now() - ${`${100 + i} seconds`}::interval)`;
      await raiseAlarm({ db }, inc!.id, { level: 3, symbol: 'SYNTH', drill: false, reason: 'r', ...AUTO_EXIT_IN_PROGRESS });
      await db.update(watches).set({ status: 'CANCELLED' }).where(eq(watches.id, w!.id)); // never ARMED again: the policy cannot send
      ids.push({ w: w!.id, e: e!.id });
    }
    sent.length = 0;
    const worker = composeWorker({ db, redis, cg, rpc: () => slow as never, idl, signer: await generateKeyPairSigner(), send, log: { warn: (_o, m) => warns.push(m) } }); // real clock: the audit rows are 100 s old
    worker.startJobs();
    worker.jobs.sentSweep();
    await vi.waitFor(() => expect(polled).toHaveLength(1), { timeout: 3000 });
    worker.stopJobs(); // lose(): the oldest row (index 1) is being polled
    await new Promise((r) => setTimeout(r, 700)); // long enough for the second row, were it not skipped
    expect(polled).toHaveLength(1);
    const st = async (i: number) => (await db.select().from(executions).where(eq(executions.id, ids[i]!.e)))[0]!.status;
    expect([await st(1), await st(0)]).toEqual(['failed', 'sent']);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ status: 'manual_needed', statusText: 'Auto-exit did not run: watch_not_armed. Exit manually' });
    expect(f.sends).toHaveLength(0);
  });

  it('startJobs writes the heartbeat at once; stopJobs clears every timer', async () => {
    const worker = await compose(fakeRpc(), null);
    redisSets.length = 0;
    worker.startJobs();
    await new Promise((r) => setTimeout(r, 20));
    expect(redisSets.map((s) => s[0])).toEqual([HEARTBEAT_KEY]);
    expect(Number.isNaN(Date.parse(redisSets[0]![1]))).toBe(false);
    worker.stopJobs();
    expect(warns.filter((m) => m.includes('failed'))).toEqual([]);
  });
});
