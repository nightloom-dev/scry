import { NoticePush } from '@scry/shared';
import { eq } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { devices, incidents, installs, watches } from '../db/schema.js';
import { raiseNotice } from '../incidents/notifier.js';
import { createTestDb } from '../testdb.js';
import { Detector, objectKey, type AutoExit, type WatchRow } from './detector.js';
import { Metrics } from './metrics.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const WALLET = '11111111111111111111111111111112';
const MINT = 'ScrySynth1111111111111111111111111111111111';
const FIXTURE = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../packages/shared/fixtures/push.notice.json', import.meta.url)), 'utf8')) as Record<string, string>;
const manual: AutoExit = async () => ({ status: 'manual', reason: 'test' });

describe.skipIf(!DB)('notice push (ADR-0022)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase;
  const sent: Record<string, string>[] = [];
  let failing = false;
  const send = async (_t: string, data: Record<string, string>) => { if (failing) throw new Error('fcm down'); sent.push(data); };
  let n = 0;
  beforeAll(async () => {
    tdb = await createTestDb(DB!); db = drizzle(tdb.pg);
    await db.insert(installs).values({ installToken: 'inst', wallet: WALLET });
    await db.insert(devices).values({ installToken: 'inst', fcmToken: 'fcm-1' });
  });
  afterAll(async () => { await tdb.drop(); });

  const watch = async (o: Partial<typeof watches.$inferInsert> = {}): Promise<WatchRow> => {
    const L = 'abcdefghijkmnopqrstuvwxyz';
    const mint = `${MINT.slice(0, 40)}${L[n % 25]}${L[Math.floor(n++ / 25)]}`;
    const [w] = await db.insert(watches).values({ wallet: WALLET, mint, pool: 'P', dex: 'other', cluster: 'mainnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED', protectedAmount: 1000n, ...o }).returning();
    return { id: w!.id, wallet: WALLET, mint, pool: 'P', cluster: 'mainnet', dex: 'other', mode: w!.mode, sensitivity: w!.sensitivity, status: w!.status, protectedAmount: 1000n, symbol: 'SYNTH', drill: false };
  };
  const setup = (w: WatchRow) => {
    let clock = 0;
    const d = new Detector({ db, send, autoExit: manual, metrics: new Metrics(), now: () => clock, log: { warn: () => {} } });
    d.setWatches([w]);
    const o = objectKey('mainnet', w.mint);
    const feed = (ev: Parameters<Detector['ingest']>[0]) => { clock = Math.max(clock, ev.at); return d.ingest(ev); };
    const reserve = (at: number, slot: number, frac: number) => feed({ type: 'reserve', object: o, at, slot, base: 1000 * (1 - frac), quote: 1000 * (1 - frac) });
    return { d, o, feed, reserve };
  };
  /** S1 L2 (20% off). */
  const l2 = async (s: ReturnType<typeof setup>, at = 10_000) => { await s.reserve(at - 10_000, 1, 0); await s.reserve(at, 2, 0.2); };
  /** S6 L1. */
  const l1 = async (s: ReturnType<typeof setup>) => { s.d.setInsiderData(s.o, { topHolders: { H: 1000 } }); await s.feed({ type: 'trade', sig: 'sg1', object: s.o, at: 1000, side: 'sell', wallet: 'H', amount: 300, usd: 1 }); };

  it('headsup: a heads-up notice that parses and has the fixture keys; exit 1 for a call_only watch', async () => {
    const w = await watch({ mode: 'call_only', status: 'CALL_ONLY' }); const s = setup(w); sent.length = 0;
    await l2(s);
    expect(sent).toHaveLength(1);
    const p = NoticePush.parse(sent[0]);
    expect(p).toMatchObject({ type: 'notice', level: '2', style: 'headsup', exit: '1', drill: '0', cluster: 'mainnet', symbol: 'SYNTH', mint: w.mint });
    expect(p.reason).toMatch(/^LP -/);
    expect(p.detail).toMatch(/Pool liquidity fell .*\. Guard is call-only\.$/);
    expect(Object.keys(sent[0]!).filter((k) => k !== 'logoUrl').sort()).toEqual(Object.keys(FIXTURE).sort());
  });

  it('silent: a quiet notice without the exit button', async () => {
    const w = await watch(); const s = setup(w); sent.length = 0;
    await l1(s);
    const p = NoticePush.parse(sent[0]);
    expect(sent).toHaveLength(1);
    expect(p).toMatchObject({ level: '1', style: 'quiet', exit: '0' });
    const q = await watch({ sensitivity: 'quiet' }); const sq = setup(q); sent.length = 0;
    await l2(sq); // quiet sensitivity, L2: silent
    expect(NoticePush.parse(sent[0])).toMatchObject({ level: '2', style: 'quiet', exit: '0' });
  });

  it('exit is 0 for a pin (no position) and a drill is marked', async () => {
    const w = { ...(await watch({ mode: 'pin', status: 'CALL_ONLY' })), drill: true }; const s = setup(w); sent.length = 0;
    await l2(s);
    expect(NoticePush.parse(sent[0])).toMatchObject({ style: 'headsup', exit: '0', drill: '1' });
  });

  it('call: an alarm and no notice', async () => {
    const w = await watch({ sensitivity: 'combat' }); const s = setup(w); sent.length = 0;
    await l2(s); // combat L2: call_autoexit (auto-exit only at L3, so L2 is a call)
    expect(sent.map((x) => x.type)).toEqual(['alarm']);
  });

  it('a second pass with the same level and reason sends nothing; level 1 then 2 sends a second notice', async () => {
    const w = await watch(); const s = setup(w); sent.length = 0;
    await l1(s);
    await l1(s); // same signal inside the dedupe window
    expect(sent).toHaveLength(1);
    await l2(s, 20_000);
    expect(sent.map((x) => [x.level, x.style])).toEqual([['1', 'quiet'], ['2', 'headsup']]);
    await s.reserve(21_000, 5, 0.21); // same level, same reason
    expect(sent).toHaveLength(2);
  });

  it('a changed reason at the same level sends again, a lower level does not; notice then alarm, then no more notices', async () => {
    const w = await watch(); const s = setup(w); sent.length = 0;
    await l2(s);
    const [inc] = await db.select().from(incidents).where(eq(incidents.watchId, w.id));
    const nd = { db, send };
    const base = { level: 2 as const, style: 'headsup' as const, symbol: 'SYNTH', drill: false, exit: true };
    expect((await raiseNotice(nd, inc!.id, { ...base, reason: 'Another reason' })).pushed).toBe(1);
    expect((await raiseNotice(nd, inc!.id, { ...base, level: 1, style: 'quiet', reason: 'Third' })).pushed).toBe(0);
    expect(sent.map((x) => x.type)).toEqual(['notice', 'notice']);
    await s.reserve(30_000, 6, 0.6); // L3: the alarm rings
    expect(sent.map((x) => x.type)).toEqual(['notice', 'notice', 'alarm']);
    expect((await raiseNotice(nd, inc!.id, { ...base, reason: 'After the ring' })).pushed).toBe(0);
  });

  it('a resolved incident gets no notice', async () => {
    const w = await watch(); const s = setup(w); sent.length = 0;
    await l1(s); sent.length = 0;
    const [inc] = await db.select().from(incidents).where(eq(incidents.watchId, w.id));
    await db.update(incidents).set({ resolvedAt: new Date() }).where(eq(incidents.id, inc!.id));
    const r = await raiseNotice({ db, send }, inc!.id, { level: 2, style: 'headsup', symbol: 'SYNTH', drill: false, exit: true, reason: 'x' });
    expect([r.pushed, sent.length]).toEqual([0, 0]);
  });

  it('two concurrent passes send one notice', async () => {
    const w = await watch(); const a = setup(w), b = setup(w); sent.length = 0;
    await Promise.all([l2(a), l2(b)]);
    expect(sent.filter((x) => x.type === 'notice')).toHaveLength(1);
  });

  it('a failing sender does not break the pass', async () => {
    const w = await watch(); const s = setup(w); sent.length = 0; failing = true;
    try { await expect(l2(s)).resolves.toBeUndefined(); } finally { failing = false; }
    expect(sent).toHaveLength(0);
    expect(await db.select().from(incidents).where(eq(incidents.watchId, w.id))).toHaveLength(1);
  });
});
