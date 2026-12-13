import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { AlarmPush, IncidentDetail, IncidentsResponse, routes } from '@scry/shared';
import { sql } from 'drizzle-orm';
import { pino } from 'pino';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { SignJWT } from 'jose';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import { createTestDb } from '../testdb.js';
import { devices, incidents, installs, users, watches } from '../db/schema.js';
import { fcmTransport } from './notifier.js';
import { MAX_REPEATS, MISSED_CALL_MS, REPEAT_AFTER_MS, openOrJoinIncident, raiseAlarm, sweepMissed, sweepRepeats, type NotifierDeps } from './notifier.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const REDIS = process.env.SCRY_TEST_REDIS_URL;
const MINT = 'GMMthHrj6JBSHntQHCDy2NdAAVy3EY797bC7nU1zyZdT';
// distinct mints: one active watch per (wallet, mint, cluster)
const B58 = 'abcdefghijkmnopqrstuvwxyz';
const mintOf = (n: number) => `${MINT.slice(0, 42)}${B58[n % 25]}${B58[Math.floor(n / 25)]}`;
const WALLET = '11111111111111111111111111111112';
const OTHER = '11111111111111111111111111111113';

describe.skipIf(!DB || !REDIS)('incidents, devices, notifier (Postgres)', () => {
  const prefix = `t${randomBytes(4).toString('hex')}:`;
  const jwtKey = generateKeyPairSync('ed25519').privateKey;
  let tdb: Awaited<ReturnType<typeof createTestDb>>, pg: postgres.Sql, redis: Redis, db: PostgresJsDatabase, app: FastifyInstance;
  const sent: { token: string; data: Record<string, string> }[] = [];
  const send = async (token: string, data: Record<string, string>) => { sent.push({ token, data }); };

  beforeAll(async () => {
    tdb = await createTestDb(DB!);
    pg = tdb.pg;
    db = drizzle(pg);
    redis = new Redis(REDIS!);
    app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1,
      auth: { db, redis, jwtKey, sgtMints: async () => [], domain: 'd', uri: 'https://d', prefix } });
    await db.insert(users).values([{ wallet: WALLET }, { wallet: OTHER }]);
  });
  afterAll(async () => {
    await app.close(); await tdb.drop(); redis.disconnect();
  });

  const bearer = async (w: string) => ({ authorization: `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(w).setIssuedAt().setExpirationTime('10m').sign(jwtKey)}` });
  const newInstall = async (wallet: string | null) => {
    const installToken = randomBytes(8).toString('hex');
    await db.insert(installs).values({ installToken, wallet });
    return installToken;
  };
  const putDevice = (t: string, fcmToken: string) => app.inject({ method: 'POST', url: routes.devices.path, headers: { 'x-install-token': t },
    payload: { fcmToken, locale: 'en', sensitivity: 'normal', appVersion: '1.0.0' } });
  let n = 0;
  const newWatch = async (wallet: string) => (await db.insert(watches).values({ wallet, mint: mintOf(n++), pool: 'p', dex: 'other', cluster: 'devnet',
    mode: 'auto', sensitivity: 'normal', status: 'ARMED' }).returning({ id: watches.id }))[0]!.id;
  /** An incident that rings (or not): the detector's two phases, with any open incident of the watch resolved first. */
  const createIncident = async (d: NotifierDeps, n: ReturnType<typeof inc> & { ring: boolean }) => {
    await d.db.update(incidents).set({ resolvedAt: d.now?.() ?? new Date() }).where(and(eq(incidents.watchId, n.watchId), isNull(incidents.resolvedAt)));
    const o = await openOrJoinIncident(d, { watchId: n.watchId, level: n.level, signals: n.signals, symbol: n.symbol, drill: n.drill, headline: n.headline });
    if (!o) throw new Error('no incident');
    const r = n.ring ? await raiseAlarm(d, o.id, { level: n.level, symbol: n.symbol, drill: n.drill, reason: n.reason, statusText: n.statusText, tts: n.tts }) : { pushed: 0 };
    return { id: o.id, pushed: r.pushed };
  };
  const inc = (watchId: string) => ({ watchId, level: 3 as const, signals: ['S1'], symbol: 'DRILL', drill: true,
    headline: { key: 'headline.lp_removed', params: { pct: 42 } }, ring: true, reason: 'LP -42% in 12 s', statusText: 'Manual exit needed', tts: 'DRILL: liquidity minus forty two percent.' });

  it('incident list order is stable for incidents with the same started_at', async () => {
    const w = await newWatch(WALLET);
    const at = new Date('2026-01-01T00:00:00Z');
    const ids = [] as string[];
    for (let k = 0; k < 6; k++) ids.push((await createIncident({ db, send, now: () => at }, { ...inc(w), ring: false })).id);
    const expected = [...ids].sort().reverse();
    for (let k = 0; k < 3; k++) {
      const res = await app.inject({ method: 'GET', url: routes.incidents.path, headers: await bearer(WALLET) });
      const got = IncidentsResponse.parse(res.json()).incidents.filter((i) => ids.includes(i.id)).map((i) => i.id);
      expect(got).toEqual(expected);
    }
  });

  it('timeline: events with the same ts come back in insertion order', async () => {
    const w = await newWatch(WALLET);
    for (let k = 0; k < 8; k++) {
      const { id } = await createIncident({ db, send, now: () => new Date('2026-01-01T00:00:00Z') }, { ...inc(w), ring: false });
      const at = new Date('2026-01-01T00:00:05Z').toISOString();
      const kinds = k % 2 ? ['ack', 'tx', 'call'] : ['tx', 'ack', 'call']; // both orders; the id (random uuid) must not matter
      for (const kind of kinds) await pg`insert into incident_events (incident_id, ts, kind, data) values (${id}, ${at}::timestamptz, ${kind}, '{}'::jsonb)`;
      await pg`update incident_events set data = '{"x":1}'::jsonb where incident_id = ${id} and kind = 'tx'`; // a rewrite moves the physical row, not its position in the timeline
      const res = await app.inject({ method: 'GET', url: routes.incident.path.replace(':id', id), headers: await bearer(WALLET) });
      expect(IncidentDetail.parse(res.json()).events.map((e) => e.kind).slice(1)).toEqual(kinds);
    }
  });

  it('devices upserts by install token; a new FCM token replaces the old one', async () => {
    const t = await newInstall(WALLET);
    expect((await putDevice(t, 'fcm-1')).json()).toEqual({ ok: true });
    expect((await putDevice(t, 'fcm-2')).statusCode).toBe(200);
    const rows = await db.select().from(devices).where(eq(devices.installToken, t));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ fcmToken: 'fcm-2', locale: 'en' });
    expect((await app.inject({ method: 'POST', url: routes.devices.path, payload: {} })).statusCode).toBe(401);
  });

  it('push payload passes AlarmPush.parse and goes to the wallet devices', async () => {
    const t = await newInstall(WALLET);
    await putDevice(t, 'fcm-push');
    sent.length = 0;
    const r = await createIncident({ db, send }, inc(await newWatch(WALLET)));
    expect(r.pushed).toBeGreaterThan(0);
    const msg = sent.find((s) => s.token === 'fcm-push')!;
    expect(AlarmPush.parse(msg.data)).toMatchObject({ incidentId: r.id, level: '3', status: 'manual_needed', drill: '1', cluster: 'devnet' });
  });

  it('no ack for 45 s marks the incident missed; sweep is idempotent; ack stops it', async () => {
    const t = await newInstall(WALLET);
    await putDevice(t, 'fcm-miss');
    const w = await newWatch(WALLET);
    const t0 = new Date('2026-12-12T10:00:00Z');
    const a = await createIncident({ db, send, now: () => t0 }, inc(w));
    const b = await createIncident({ db, send, now: () => t0 }, inc(w));
    await sweepMissed(db, new Date(t0.getTime() + MISSED_CALL_MS - 1)); // other tests' older incidents may fall in
    expect(await status(a.id)).toBe('pending');
    // ack b over HTTP (install auth), twice
    const ack = () => app.inject({ method: 'POST', url: `/v1/incidents/${b.id}/ack`, headers: { 'x-install-token': t }, payload: { action: 'answer' } });
    expect((await ack()).json()).toEqual({ ok: true });
    expect((await ack()).statusCode).toBe(200);
    const at = new Date(t0.getTime() + MISSED_CALL_MS);
    expect(await sweepMissed(db, at)).toBeGreaterThanOrEqual(1);
    expect(await status(a.id)).toBe('missed');
    expect(await status(b.id)).toBe('answered');
    expect(await sweepMissed(db, at)).toBe(0);
  });

  it('ack only from a device the incident is addressed to; list and detail only for the wallet', async () => {
    const mine = await newInstall(WALLET); await putDevice(mine, 'fcm-own');
    const foreign = await newInstall(OTHER); await putDevice(foreign, 'fcm-foreign');
    const { id } = await createIncident({ db, send }, inc(await newWatch(WALLET)));
    const ack = (t: string) => app.inject({ method: 'POST', url: `/v1/incidents/${id}/ack`, headers: { 'x-install-token': t }, payload: { action: 'dismiss' } });
    expect((await ack(foreign)).statusCode).toBe(404);
    expect((await ack(mine)).statusCode).toBe(200);

    const list = await app.inject({ method: 'GET', url: routes.incidents.path, headers: await bearer(WALLET) });
    expect(IncidentsResponse.parse(list.json()).incidents.find((i) => i.id === id)).toMatchObject({ call: 'declined', symbol: 'DRILL', cluster: 'devnet' });
    expect(IncidentsResponse.parse((await app.inject({ method: 'GET', url: routes.incidents.path, headers: await bearer(OTHER) })).json()).incidents.some((i) => i.id === id)).toBe(false);
    const det = await app.inject({ method: 'GET', url: `/v1/incidents/${id}`, headers: await bearer(WALLET) });
    expect(IncidentDetail.parse(det.json()).events.map((e) => e.kind)).toContain('ack');
    expect((await app.inject({ method: 'GET', url: `/v1/incidents/${id}`, headers: await bearer(OTHER) })).statusCode).toBe(404);
  });

  const status = async (id: string) => (await db.select().from(incidents).where(eq(incidents.id, id)))[0]!.callStatus;
  const at = (t0: Date, ms: number) => new Date(t0.getTime() + ms);

  it('push never decides whether the incident reaches voicemail: no transport, no devices, throwing transport', async () => {
    const t0 = new Date('2026-12-12T11:00:00Z');
    const w = await newWatch(WALLET);
    const boom = async () => { throw new Error('fcm down'); };
    const t = await newInstall(WALLET); await putDevice(t, 'fcm-boom');
    const a = await createIncident({ db, now: () => t0 }, inc(w)); // no transport
    const b = await createIncident({ db, send: boom, now: () => t0 }, inc(await newWatch(OTHER))); // no devices for OTHER here
    const c = await createIncident({ db, send: boom, now: () => t0 }, inc(w)); // every send fails
    expect([a.pushed, b.pushed, c.pushed]).toEqual([0, 0, 0]);
    await sweepMissed(db, at(t0, MISSED_CALL_MS));
    for (const x of [a, b, c]) expect(await status(x.id)).toBe('missed');
  });

  it('ring=false: no call event, never missed', async () => {
    const t0 = new Date('2026-12-12T11:10:00Z');
    sent.length = 0;
    const r = await createIncident({ db, send, now: () => t0 }, { ...inc(await newWatch(WALLET)), ring: false });
    expect(r.pushed).toBe(0);
    await sweepMissed(db, at(t0, 10 * MISSED_CALL_MS));
    expect(await status(r.id)).toBe('pending');
    const list = IncidentsResponse.parse((await app.inject({ method: 'GET', url: routes.incidents.path, headers: await bearer(WALLET) })).json());
    expect(list.incidents.find((i) => i.id === r.id)!.call).toBeNull(); // never rang
  });

  it('repeat call: two repeats then stop; none after ack, resolve, execution, or below level 3', async () => {
    const t0 = new Date('2026-12-12T12:00:00Z');
    const t = await newInstall(WALLET); await putDevice(t, 'fcm-rep');
    const mk = async (patch: object = {}) => (await createIncident({ db, send, now: () => t0 }, { ...inc(await newWatch(WALLET)), ...patch })).id;
    const main = await mk();
    const acked = await mk();
    const resolved = await mk();
    const low = await mk({ level: 2 });
    const exec = await mk();
    await db.update(incidents).set({ resolvedAt: t0 }).where(eq(incidents.id, resolved));
    const [e] = await db.execute(sql`insert into executions (watch_id, incident_id, stage, signature, status)
      select watch_id, id, 'A', ${'sig' + randomBytes(4).toString('hex')}, 'confirmed' from incidents where id = ${exec} returning id`);
    await db.update(incidents).set({ executionId: e!.id as string }).where(eq(incidents.id, exec));
    expect((await app.inject({ method: 'POST', url: `/v1/incidents/${acked}/ack`, headers: { 'x-install-token': t }, payload: { action: 'answer' } })).statusCode).toBe(200);

    const rings = async (id: string) => Number((await pg`select count(*) from incident_events where incident_id = ${id} and kind = 'call' and data ? 'push'`)[0]!.count);
    const d = { db, send };
    let at_ = MISSED_CALL_MS;
    await sweepMissed(db, at(t0, at_));
    await sweepRepeats(d, at(t0, at_)); // too early for the main incident (other tests' older incidents may repeat)
    expect(await rings(main)).toBe(1);
    sent.length = 0;
    for (let n = 1; n <= MAX_REPEATS; n++) {
      at_ = n * REPEAT_AFTER_MS;
      await sweepRepeats(d, at(t0, at_));
      expect(await status(main)).toBe('pending'); // the 45 s rule applies again
      expect(await rings(main)).toBe(1 + n);
      await sweepRepeats(d, at(t0, at_)); // already claimed: no second ring
      expect(await rings(main)).toBe(1 + n);
      await sweepMissed(db, at(t0, at_ + MISSED_CALL_MS - 1000));
      expect(await status(main)).toBe('pending'); // the 45 s count restarts at the repeat
      await sweepMissed(db, at(t0, at_ + MISSED_CALL_MS));
      expect(await status(main)).toBe('missed');
    }
    expect(sent.filter((m) => m.token === 'fcm-rep' && m.data.incidentId === main)).toHaveLength(MAX_REPEATS);
    await sweepRepeats(d, at(t0, 10 * REPEAT_AFTER_MS)); // no third repeat
    expect(await rings(main)).toBe(1 + MAX_REPEATS);
    for (const id of [acked, resolved, low, exec]) expect(await rings(id)).toBe(1);
    expect(await status(acked)).toBe('answered');
  });

  it('a malformed FCM_SERVICE_ACCOUNT does not throw and is not logged', async () => {
    const lines: string[] = [];
    const log = pino({ level: 'warn' }, { write: (m: string) => { lines.push(m); } });
    expect(await fcmTransport('{"private_key": "SECRET-VALUE" oops', log)).toBeUndefined();
    expect(await fcmTransport(undefined, log)).toBeUndefined();
    expect(lines).toHaveLength(2);
    expect(lines.join()).not.toContain('SECRET');
  });

  it('an install that signed in but has no device row can ack', async () => {
    const t = await newInstall(WALLET);
    const { id } = await createIncident({ db, now: () => new Date() }, inc(await newWatch(WALLET)));
    const r = await app.inject({ method: 'POST', url: `/v1/incidents/${id}/ack`, headers: { 'x-install-token': t }, payload: { action: 'answer' } });
    expect(r.statusCode).toBe(200);
    expect(await status(id)).toBe('answered');
  });
});
