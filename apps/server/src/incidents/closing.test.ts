import { randomBytes } from 'node:crypto';
import { generateKeyPairSync } from 'node:crypto';
import { IncidentDetail } from '@scry/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { Redis } from 'ioredis';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import { executions, incidents, users, watches } from '../db/schema.js';
import { createTestDb } from '../testdb.js';
import { cancelIfClosed } from '../trade/watches.js';
import { INCIDENT_QUIET_MS, REPEAT_AFTER_MS, claimRing, openOrJoinIncident, sweepRepeats } from './notifier.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const REDIS = process.env.SCRY_TEST_REDIS_URL;
const WALLET = '11111111111111111111111111111114';
const T0 = new Date('2026-12-12T10:00:00Z');
const at = (ms: number) => new Date(T0.getTime() + ms);

describe.skipIf(!DB || !REDIS)('closing incidents (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase, redis: Redis, app: ReturnType<typeof buildApp>;
  const jwtKey = generateKeyPairSync('ed25519').privateKey;
  beforeAll(async () => {
    tdb = await createTestDb(DB!); db = drizzle(tdb.pg); redis = new Redis(REDIS!);
    app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth: { db, redis, jwtKey, sgtMints: async () => [], domain: 'd', uri: 'https://d', prefix: `c${randomBytes(4).toString('hex')}:` } });
    await db.insert(users).values({ wallet: WALLET });
  });
  afterAll(async () => { await app.close(); await tdb.drop(); redis.disconnect(); });

  let n = 0;
  const MINT = 'GMMthHrj6JBSHntQHCDy2NdAAVy3EY797bC7nU1zyZdT', B58 = 'abcdefghijkmnopqrstuvwxyz';
  const mintOf = () => { const k = n++; return `${MINT.slice(0, 42)}${B58[k % 25]}${B58[Math.floor(k / 25)]}`; };
  const newWatch = async () => (await db.insert(watches).values({ wallet: WALLET, mint: mintOf(), pool: 'p', dex: 'other', cluster: 'devnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED', guardPda: `g${n}` }).returning())[0]!;
  const sigRaw = (watchId: string, now: Date) => openOrJoinIncident({ db, now: () => now }, { watchId, level: 2, signals: ['S1'], symbol: null, drill: false, headline: { key: 'h', params: {} } });
  const sig = async (watchId: string, now: Date) => (await sigRaw(watchId, now))!;
  const row = async (id: string) => (await db.select().from(incidents).where(eq(incidents.id, id)))[0]!;
  const openCount = async (watchId: string) => (await db.select().from(incidents).where(and(eq(incidents.watchId, watchId), isNull(incidents.resolvedAt)))).length;
  const getAs = async (id: string) => {
    const jwt = await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(WALLET).setIssuedAt().setExpirationTime('10m').sign(jwtKey);
    const r = await app.inject({ method: 'GET', url: `/v1/incidents/${id}`, headers: { authorization: `Bearer ${jwt}` } }); return (r.statusCode === 200 ? IncidentDetail.parse(r.json()) : (() => { throw new Error(r.body); })());
  };
  const exec = (watchId: string, incidentId: string, status: string) => db.insert(executions).values({ watchId, incidentId, stage: 'A', signature: `${'c'.repeat(80)}${String(n++).padStart(8, '1')}`, status }).returning().then((r) => r[0]!);

  it('an executed incident that is resolved still reports auto_executed; one closed without execution reports resolved; open reports manual_needed', async () => {
    const w = await newWatch();
    const a = await sig(w.id, T0);
    expect((await getAs(a.id)).status).toBe('manual_needed');
    const e = await exec(w.id, a.id, 'confirmed');
    await db.update(incidents).set({ executionId: e.id, resolvedAt: T0 }).where(eq(incidents.id, a.id));
    expect((await getAs(a.id)).status).toBe('auto_executed');
    const b = await sig(w.id, at(1000));
    expect(b.id).not.toBe(a.id); // resolved incident is never joined
    await db.update(incidents).set({ resolvedAt: T0 }).where(eq(incidents.id, b.id));
    expect((await getAs(b.id)).status).toBe('resolved');
  });

  it('cancelIfClosed on a closed Guard cancels the watch and resolves its open incident; an execution in flight is untouched', async () => {
    const w = await newWatch();
    const a = await sig(w.id, T0);
    const e = await exec(w.id, a.id, 'sent');
    await cancelIfClosed(db, w, false, at(5));
    expect((await db.select().from(watches).where(eq(watches.id, w.id)))[0]!.status).toBe('CANCELLED');
    expect((await row(a.id)).resolvedAt).toEqual(at(5));
    expect((await getAs(a.id)).status).toBe('resolved');
    expect((await db.select().from(executions).where(eq(executions.id, e.id)))[0]!.status).toBe('sent');
    // a finalize arriving later records the execution without reopening
    await db.update(incidents).set({ executionId: e.id }).where(eq(incidents.id, a.id));
    expect((await row(a.id)).resolvedAt).not.toBeNull();
    expect((await getAs(a.id)).status).toBe('auto_executed');
  });

  it('a closed Guard of a watch with a confirmed execution is not cancelled and its incident is not closed by the cancel path', async () => {
    const w = await newWatch();
    const a = await sig(w.id, T0);
    await exec(w.id, a.id, 'confirmed');
    await cancelIfClosed(db, w, false);
    expect((await row(a.id)).resolvedAt).toBeNull();
  });

  it('quiet: 6 h and 1 ms after the last signal and ring closes the old incident and opens a new one; 1 ms earlier joins', async () => {
    const w = await newWatch();
    const a = await sig(w.id, T0);
    await claimRing({ db, now: () => at(1000) }, a.id, 1, 2, 1);
    const last = 1000;
    const j = await sig(w.id, at(last + INCIDENT_QUIET_MS)); // exactly the limit: still quiet-not-long-enough
    expect(j).toMatchObject({ id: a.id, joined: true });
    const lastSignal = last + INCIDENT_QUIET_MS; // the join counted as a signal
    const k = await sig(w.id, at(lastSignal + INCIDENT_QUIET_MS - 1));
    expect(k.id).toBe(a.id);
    const m = await sig(w.id, at(lastSignal + INCIDENT_QUIET_MS - 1 + INCIDENT_QUIET_MS + 1));
    expect(m).toMatchObject({ joined: false });
    expect(m.id).not.toBe(a.id);
    expect((await row(a.id)).resolvedAt).not.toBeNull();
    expect(await openCount(w.id)).toBe(1);
  });

  it('quiet counts the last ring too: an old signal with a fresh ring joins', async () => {
    const w = await newWatch();
    const a = await sig(w.id, T0);
    await claimRing({ db, now: () => at(INCIDENT_QUIET_MS) }, a.id, 1, 2, 1);
    expect((await sig(w.id, at(INCIDENT_QUIET_MS + INCIDENT_QUIET_MS))).id).toBe(a.id);
    expect((await sig(w.id, at(3 * INCIDENT_QUIET_MS + 1))).id).not.toBe(a.id);
  });

  it('quiet never closes an incident with an execution in flight', async () => {
    const w = await newWatch();
    const a = await sig(w.id, T0);
    await exec(w.id, a.id, 'sent');
    const b = await sig(w.id, at(10 * INCIDENT_QUIET_MS));
    expect(b).toMatchObject({ id: a.id, joined: true });
    expect((await row(a.id)).resolvedAt).toBeNull();
  });

  it('a signal racing a close: never two open incidents, no unique-violation error (30 pairs)', async () => {
    for (let i = 0; i < 30; i++) {
      const w = await newWatch();
      const a = await sig(w.id, T0);
      const closer = i % 2 ? cancelIfClosed(db, w, false, at(10)) : sig(w.id, at(INCIDENT_QUIET_MS + 10 + i)); // watch close, or a signal that is itself a quiet close
      const results = await Promise.allSettled([sig(w.id, at(INCIDENT_QUIET_MS + 20 + i)), closer]);
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(await openCount(w.id)).toBeLessThanOrEqual(1);
      void a;
    }
  }, 60_000);

  it('sweepRepeats does not ring for a resolved incident', async () => {
    const w = await newWatch();
    const a = await sig(w.id, T0);
    await db.update(incidents).set({ callStatus: 'missed', lastRingAt: T0, ringCount: 1, signals: { codes: ['S1'], symbol: null, drill: false, ringLevel: 3, ring: 1 }, resolvedAt: at(1) }).where(eq(incidents.id, a.id));
    const before = (await row(a.id)).ringCount;
    await sweepRepeats({ db }, at(10 * REPEAT_AFTER_MS));
    expect((await row(a.id)).ringCount).toBe(before);
  });
  const allOf = async (watchId: string) => db.select().from(incidents).where(eq(incidents.watchId, watchId));
  const finish = (watchId: string, how: 'exec' | 'cancel') => how === 'exec'
    ? db.transaction(async (tx) => { await tx.update(watches).set({ status: 'EXECUTED' }).where(eq(watches.id, watchId)); await tx.update(incidents).set({ resolvedAt: new Date() }).where(and(eq(incidents.watchId, watchId), isNull(incidents.resolvedAt))); })
    : db.select().from(watches).where(eq(watches.id, watchId)).then(([w]) => cancelIfClosed(db, w!, false));

  it('a signal after the keeper finalized (EXECUTED) or after a cancel opens no incident and records nothing', async () => {
    for (const how of ['exec', 'cancel'] as const) {
      const w = await newWatch();
      const a = await sig(w.id, T0);
      await finish(w.id, how);
      expect(await sigRaw(w.id, at(4000))).toBeNull();
      expect((await allOf(w.id)).map((r) => r.id)).toEqual([a.id]);
      expect((await row(a.id)).resolvedAt).not.toBeNull();
    }
  });

  it('a signal racing the keeper finalize or a cancel (25 pairs each): never an open incident on a finished watch', async () => {
    for (const how of ['exec', 'cancel'] as const) for (let i = 0; i < 25; i++) {
      const w = await newWatch();
      await sig(w.id, T0);
      const r = await Promise.allSettled([sigRaw(w.id, at(100 + i)), finish(w.id, how), sigRaw(w.id, at(200 + i))]);
      expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
      expect(await openCount(w.id)).toBe(0);
    }
  }, 60_000);
});
