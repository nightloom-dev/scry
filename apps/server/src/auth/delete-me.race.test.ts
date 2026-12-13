import { randomBytes, randomUUID } from 'node:crypto';
import { getAddressDecoder } from '@solana/kit';
import { eq, sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import { openOrJoinIncident, raiseAlarm } from '../incidents/notifier.js';
import * as S from '../db/schema.js';
import { keeperTx } from '../keeper/db.js';
import { createTestDb } from '../testdb.js';
import { deleteWallet } from './delete-me.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const REDIS = process.env.SCRY_TEST_REDIS_URL;
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const code = (e: unknown) => String((e as { cause?: { code?: string } })?.cause?.code ?? (e as { code?: string })?.code ?? e);

describe.skipIf(!DB || !REDIS)('deleteWallet against writers of incident events (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, pg: postgres.Sql, db: PostgresJsDatabase, redis: Redis, app: FastifyInstance;
  const prefix = `t${randomBytes(4).toString('hex')}:`;
  beforeAll(async () => {
    tdb = await createTestDb(DB!); pg = tdb.pg; db = drizzle(pg); redis = new Redis(REDIS!);
    app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth: { db, redis, jwtKey: (await import('node:crypto')).generateKeyPairSync('ed25519').privateKey, domain: 'd', uri: 'u', prefix, sgtMints: async () => [] } });
  });
  afterAll(async () => { await app.close(); await tdb.drop(); redis.disconnect(); });

  /** A wallet with an install, an armed watch, an open incident with one event and an unfinished execution. */
  async function seed() {
    const w = getAddressDecoder().decode(randomBytes(32)), install = `I${randomBytes(6).toString('hex')}`;
    await db.insert(S.users).values({ wallet: w });
    await db.insert(S.installs).values({ installToken: install, wallet: w });
    const [watch] = await db.insert(S.watches).values({ wallet: w, mint: 'M', dex: 'damm', cluster: 'devnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED' }).returning();
    const [inc] = await db.insert(S.incidents).values({ watchId: watch!.id, level: '2', signals: { codes: ['S1'], symbol: null, drill: false }, headline: {}, callStatus: 'pending' }).returning();
    await db.insert(S.incidentEvents).values({ incidentId: inc!.id, kind: 'signal', data: {} });
    const [ex] = await db.insert(S.executions).values({ watchId: watch!.id, incidentId: inc!.id, stage: 'A', signature: `X${randomUUID()}`, status: 'sent' }).returning();
    return { w, install, watch: watch!, incId: inc!.id, exId: ex!.id };
  }
  type Seed = Awaited<ReturnType<typeof seed>>;

  /** Nothing of the wallet is left, including rows a late writer could have made. */
  async function expectGone(s: Seed) {
    const n = async (t: string, col: string, v: string) => (await pg.unsafe(`select count(*)::int as n from "${t}" where ${col} = $1`, [v]))[0]!.n as number;
    expect([await n('users', 'wallet', s.w), await n('watches', 'wallet', s.w), await n('incidents', 'watch_id::text', s.watch.id),
      await n('executions', 'watch_id::text', s.watch.id), await n('incident_events', 'incident_id::text', s.incId), await n('sessions', 'wallet', s.w)]).toEqual([0, 0, 0, 0, 0, 0]);
    expect((await pg`select count(*)::int as n from incident_events e where not exists (select 1 from incidents i where i.id = e.incident_id)`)[0]!.n).toBe(0);
    expect((await pg`select count(*)::int as n from incidents i where not exists (select 1 from watches w where w.id = i.watch_id)`)[0]!.n).toBe(0);
  }

  /** `rounds` rounds of one racer against the deletion with a random 0-15 ms offset; the deletion must never fail. Returns how many racers were refused. */
  async function race(rounds: number, racer: (s: Seed) => Promise<unknown>) {
    let refused = 0;
    for (let i = 0; i < rounds; i++) {
      const s = await seed();
      const [r, d] = await Promise.allSettled([delay(Math.random() * 15).then(() => racer(s)), delay(Math.random() * 15).then(() => deleteWallet(db, s.w))]);
      expect(d.status === 'rejected' ? code(d.reason) : 'ok', `round ${i}: the deletion`).toBe('ok');
      if (r.status === 'rejected') refused++;
      await expectGone(s);
    }
    return refused;
  }

  it('25 pairs of a detector signal racing the deletion', async () => {
    await race(25, (s) => Promise.all([0, 1, 2, 3, 4, 5].map((k) => delay(k % 3).then(() => openOrJoinIncident({ db }, { watchId: s.watch.id, level: 2, signals: [`S${k}`], symbol: null, drill: false, headline: { key: 'h', params: {} } as never })))));
  }, 60_000);

  it('60 rounds of the detector ring (raiseAlarm) racing the deletion', async () => {
    await race(60, (s) => raiseAlarm({ db }, s.incId, { level: 3, symbol: null, drill: false, reason: 'r', statusText: 't', tts: 't' }));
  }, 60_000);

  it('60 rounds of the acknowledge route racing the deletion', async () => {
    await race(60, async (s) => app.inject({ method: 'POST', url: `/v1/incidents/${s.incId}/ack`, headers: { 'x-install-token': s.install }, payload: { action: 'answer' } }));
  }, 60_000);

  it('60 rounds of the database part of the keeper finalize racing the deletion: no deadlock', async () => {
    await race(60, (s) => keeperTx(db, s.watch.id, async (tx) => { // the order of keeper.ts finalize: executions, watches, incidents, event
      await tx.select({ status: S.executions.status }).from(S.executions).where(eq(S.executions.id, s.exId)).for('update');
      await tx.update(S.executions).set({ status: 'confirmed' }).where(eq(S.executions.id, s.exId));
      await tx.update(S.watches).set({ status: 'EXECUTED' }).where(eq(S.watches.id, s.watch.id));
      await tx.update(S.incidents).set({ executionId: s.exId, resolvedAt: sql`now()` }).where(eq(S.incidents.id, s.incId));
      await tx.insert(S.incidentEvents).values({ incidentId: s.incId, kind: 'tx', data: {} });
    }));
  }, 60_000);

  it('an event insert held open while the deletion runs: the deletion waits for it and removes the event', async () => {
    for (let i = 0; i < 5; i++) {
      const s = await seed();
      let del: Promise<string[]> | undefined;
      await pg.begin(async (tx) => {
        await tx`insert into incident_events (incident_id, kind, data) values (${s.incId}, 'ack', '{}')`;
        del = deleteWallet(db, s.w);
        await delay(150); // the deletion has started and is waiting on the incident row
      });
      await del;
      await expectGone(s);
    }
  }, 60_000);
});
