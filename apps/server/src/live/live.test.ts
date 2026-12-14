import { generateKeyPairSync, randomBytes } from 'node:crypto';
import net from 'node:net';
import { LiveMessage, PinMessage } from '@scry/shared';
import { eq } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { buildApp } from '../api/app.js';
import { CgClient, CreditGovernor, type CgFetch } from '../cg/client.js';
import { incidents, insiderSets, installs, watches, xrayVerdicts } from '../db/schema.js';
import { createTestDb } from '../testdb.js';
import { LIVE_WANT_KEY, livePoolChannel } from './config.js';
import type { LiveOptions } from './live.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const REDIS = process.env.SCRY_TEST_REDIS_URL;
// obviously fake, valid base58 addresses (32 to 44 characters)
const addr = (tag: string) => (`Scry${tag}`).padEnd(40, '1').replace(/[0OIl]/g, 'x');
const TOKEN = addr('Token'), TOKEN2 = addr('Token2'), W_INSIDER = addr('Insider'), W_OTHER = addr('Other'), WALLET = addr('Wallet');
let seq = 0;
const newPool = () => addr(`Pool${seq++}x${randomBytes(3).toString('hex')}`);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, ms = 4000) {
  const end = Date.now() + ms;
  while (!(await cond())) { if (Date.now() > end) throw new Error('timeout waiting for condition'); await sleep(10); }
}

type Trade = { tx: string; at: number; wallet?: string; price?: number; id?: string };
/** A CoinGecko `pools/{pool}/trades` document: newest first. */
const doc = (trades: Trade[]) => ({
  data: [...trades].sort((a, b) => b.at - a.at).map((t) => ({
    id: t.id ?? `solana_${t.tx}`, type: 'trade',
    attributes: {
      tx_hash: t.tx, tx_from_address: t.wallet ?? W_OTHER, kind: 'buy', block_timestamp: new Date(t.at).toISOString(), volume_in_usd: '12.5',
      from_token_amount: '1', to_token_amount: '2', from_token_address: addr('Quote'), to_token_address: TOKEN,
      price_from_in_usd: '150', price_to_in_usd: String(t.price ?? 0.5),
    },
  })),
});
const T0 = Date.parse('2026-12-13T10:00:00Z');
const many = (n: number, from = 0, price = 0.5): Trade[] => Array.from({ length: n }, (_, i) => ({ tx: `tx${from + i}`, at: T0 + (from + i) * 1000, price }));

class TestGovernor extends CreditGovernor { refuse = false; override allows(p: 0 | 1 | 2 | 3) { return !this.refuse && super.allows(p); } }

describe.skipIf(!DB || !REDIS)('live WebSocket endpoints', () => {
  const jwtKey = generateKeyPairSync('ed25519').privateKey;
  let tdb: Awaited<ReturnType<typeof createTestDb>>, redis: Redis, db: PostgresJsDatabase, app: FastifyInstance, base: string;
  const governor = new TestGovernor(1_000_000);
  /** What CoinGecko answers, by call number (the last entry repeats); an Error entry throws. */
  const served = new Map<string, { script: (Record<string, unknown> | Error | number)[]; calls: string[] }>();
  /** Scripts the answers of one pool; its fetches are counted in `.calls` (a stray poller of another test cannot disturb them). */
  const serve = (pool: string, script: (Record<string, unknown> | Error | number)[]) => { const e = { script, calls: [] as string[] }; served.set(pool, e); return e; };
  const fetch: CgFetch = async (url) => {
    const e = served.get(/pools\/([^/]+)\/trades/.exec(url)![1]!)!;
    e.calls.push(url);
    const r = e.script[Math.min(e.calls.length - 1, e.script.length - 1)]!;
    if (r instanceof Error) throw r;
    if (typeof r === 'number') return { status: r, headers: { get: () => null }, json: async () => ({}) };
    return { status: 200, headers: { get: () => null }, json: async () => r };
  };
  const noCache = { get: async () => null, set: async () => undefined };
  const OPTIONS: Partial<LiveOptions> = { pollMs: 80, wantRefreshMs: 60, pingMs: 60_000, idleMs: 60_000, pinsMs: 80, insiderRefreshMs: 60_000 };
  const live = (o: Partial<LiveOptions> = {}) => ({ ...OPTIONS, ...o });
  const build = async (o: Partial<LiveOptions>, withCg = true) => {
    const a = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, live: live(o),
      cg: withCg ? new CgClient({ apiKey: 'fake', cache: noCache, governor, fetch, sleep: async () => {}, random: () => 0.5 }) : undefined,
      auth: { db, redis, jwtKey, sgtMints: async () => [], domain: 'd', uri: 'https://d', prefix: `t${randomBytes(3).toString('hex')}:` } });
    await a.listen({ port: 0, host: '127.0.0.1' });
    return a;
  };
  const urlOf = (a: FastifyInstance) => `ws://127.0.0.1:${(a.server.address() as { port: number }).port}`;

  beforeAll(async () => {
    tdb = await createTestDb(DB!);
    db = drizzle(tdb.pg);
    redis = new Redis(REDIS!);
    app = await build({});
    base = urlOf(app);
    await db.insert(insiderSets).values([{ mint: TOKEN, addresses: { [W_INSIDER]: 'insider' } }, { mint: TOKEN2, addresses: { [W_OTHER]: 'insider' } }]);
  });
  afterAll(async () => { await app.close(); await tdb.drop(); redis.disconnect(); });

  const install = async () => { const installToken = randomBytes(8).toString('hex'); await db.insert(installs).values({ installToken }); return installToken; };
  const bearer = async (w: string) => `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(w).setIssuedAt().setExpirationTime('10m').sign(jwtKey)}`;

  type Client = { ws: WebSocket; msgs: unknown[]; closed: Promise<number>; of(type: string): Record<string, unknown>[] };
  /** Opens a socket and validates every message it receives against the contract. */
  function connect(path: string, headers: Record<string, string>, schema: typeof LiveMessage | typeof PinMessage, root = base): Promise<Client> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(root + path, { headers });
      const msgs: unknown[] = [];
      const closed = new Promise<number>((res) => ws.on('close', (c) => res(c)));
      ws.on('message', (d) => { const m: unknown = JSON.parse(String(d)); expect(schema.safeParse(m).success, String(d)).toBe(true); msgs.push(m); });
      ws.on('unexpected-response', (_q, res) => reject(Object.assign(new Error('status'), { status: res.statusCode })));
      ws.on('error', () => {});
      ws.on('open', () => resolve({ ws, msgs, closed, of: (t) => msgs.filter((m) => (m as { type: string }).type === t) as Record<string, unknown>[] }));
    });
  }
  const status = (path: string, headers: Record<string, string>) =>
    connect(path, headers, LiveMessage).then((c) => { c.ws.close(); return 101; }, (e: { status?: number }) => e.status);
  const open = async (pool: string, o: { token?: string; root?: string } = {}) =>
    connect(`/v1/live?pool=${pool}&token=${o.token ?? TOKEN}`, { 'x-install-token': await install() }, LiveMessage, o.root);

  it('refuses without access and with bad parameters before the handshake', async () => {
    const pool = newPool(), good = await install();
    expect(await status(`/v1/live?pool=${pool}&token=${TOKEN}`, {})).toBe(401);
    expect(await status(`/v1/live?pool=${pool}&token=${TOKEN}`, { 'x-install-token': 'unknown' })).toBe(401);
    expect(await status(`/v1/live?pool=${pool}&token=${TOKEN}&x-install-token=${good}`, {})).toBe(401); // never from the query string
    expect(await status(`/v1/live?pool=bad&token=${TOKEN}`, { 'x-install-token': good })).toBe(400);
    expect(await status(`/v1/live?pool=${pool}&token=0OIl`, { 'x-install-token': good })).toBe(400);
    expect(await status(`/v1/live?token=${TOKEN}`, { 'x-install-token': good })).toBe(400);
    expect(await status('/v1/other', { 'x-install-token': good })).toBe(404);
    expect(await status(`/v1/live/pins?mints=${TOKEN}`, {})).toBe(401);
    expect(await status(`/v1/live/pins?mints=${TOKEN}`, { 'x-install-token': good })).toBe(401); // pins need the JWT
    const auth = { authorization: await bearer(WALLET) };
    expect(await status('/v1/live/pins', auth)).toBe(400);
    expect(await status('/v1/live/pins?mints=', auth)).toBe(400);
    expect(await status('/v1/live/pins?mints=bad', auth)).toBe(400);
    expect(await status(`/v1/live/pins?mints=${TOKEN},${TOKEN}`, auth)).toBe(400); // duplicates
    expect(await status(`/v1/live/pins?mints=${[1, 2, 3, 4, 5, 6].map((n) => addr(`M${n}`)).join(',')}`, auth)).toBe(400);
  });

  it('the fourth socket of one install gets 429 and a closed socket frees a place', async () => {
    const pool = newPool();
    serve(pool, [doc([])]);
    const h = { 'x-install-token': await install() }, p = `/v1/live?pool=${pool}&token=${TOKEN}`;
    const open3 = [await connect(p, h, LiveMessage), await connect(p, h, LiveMessage), await connect(p, h, LiveMessage)];
    expect(await status(p, h)).toBe(429);
    open3[0]!.ws.close();
    await open3[0]!.closed;
    await until(async () => (await status(p, h)) === 101);
    open3.forEach((c) => c.ws.close());
  });

  it('backfills 20 oldest first, marks insiders, sends each trade once and a price only on change', async () => {
    const pool = newPool();
    const first = [...many(25), { tx: 'ins', at: T0 + 30_000, wallet: W_INSIDER, price: 0.5 }]; // 26 trades: the backfill is the newest 20
    const { calls } = serve(pool, [doc(first), doc(first), doc([...first, ...many(2, 100, 0.7)]), doc([...first, ...many(2, 100, 0.7)])]);
    const c = await open(pool);
    await until(() => calls.length >= 4);
    await sleep(120);
    const trades = c.of('trade');
    expect(trades.map((t) => t.tx)).toEqual([...first.slice(6, 25).map((t) => t.tx), 'ins', 'tx100', 'tx101']);
    expect(trades.slice(0, 20).map((t) => t.tx)).toEqual([...first.slice(6, 25).map((t) => t.tx), 'ins']);
    expect(trades.filter((t) => t.insider === true).map((t) => t.tx)).toEqual(['ins']);
    expect(new Set(trades.map((t) => t.tx)).size).toBe(trades.length);
    expect(c.of('price')).toEqual([{ type: 'price', at: new Date(T0 + 30_000).toISOString(), usd: 0.5 }, { type: 'price', at: new Date(T0 + 101_000).toISOString(), usd: 0.7 }]);
    c.ws.close();
  });

  it('a late socket on a running pool gets the recent trades without another call', async () => {
    // one poll in the life of the test: with a long interval a second call could only be the late socket's own
    const slow = await build({ pollMs: 60_000 });
    try {
      const pool = newPool(), root = urlOf(slow);
      const { calls } = serve(pool, [doc(many(3))]);
      const a = await open(pool, { root });
      await until(() => a.of('trade').length === 3);
      const b = await open(pool, { root });
      await until(() => b.of('trade').length === 3);
      expect(b.of('trade').map((t) => t.tx)).toEqual(['tx0', 'tx1', 'tx2']);
      expect(calls.length).toBe(1);
      a.ws.close(); b.ws.close();
    } finally { await slow.close(); }
  });

  it('two sockets on one pool share one poller; it stops, unsubscribes and stops asking for stats when the last one closes', async () => {
    const pool = newPool();
    const { calls } = serve(pool, [doc(many(1))]);
    const [a, b] = [await open(pool), await open(pool)];
    await sleep(500);
    expect(calls.length).toBeGreaterThan(2);
    expect(calls.length).toBeLessThan(9); // one poller: about 6 calls in 500 ms at 80 ms; two pollers would make about 12
    const channel = livePoolChannel(pool);
    expect(Number((await redis.pubsub('NUMSUB', channel))[1])).toBe(1); // one subscriber connection for the process
    const score0 = Number(await redis.zscore(LIVE_WANT_KEY, pool));
    expect(score0).toBeGreaterThan(Date.now());
    a.ws.close(); await a.closed;
    const n = calls.length;
    await sleep(300);
    expect(calls.length).toBeGreaterThan(n + 1); // the poller survives one socket
    expect(Number(await redis.zscore(LIVE_WANT_KEY, pool))).toBeGreaterThan(score0);
    b.ws.close(); await b.closed;
    await sleep(250);
    const stopped = calls.length, score1 = Number(await redis.zscore(LIVE_WANT_KEY, pool));
    await sleep(400);
    expect(calls.length).toBe(stopped);
    expect(Number(await redis.zscore(LIVE_WANT_KEY, pool))).toBe(score1);
    expect(Number((await redis.pubsub('NUMSUB', channel))[1])).toBe(0);
    await redis.zrem(LIVE_WANT_KEY, pool);
  });

  it('relays valid stats of a pool to its sockets only and drops invalid payloads', async () => {
    const [pa, pb] = [newPool(), newPool()];
    serve(pa, [doc([])]); serve(pb, [doc([])]);
    const [a, b] = [await open(pa), await open(pb)];
    await until(async () => Number((await redis.pubsub('NUMSUB', livePoolChannel(pa)))[1]) === 1 && Number((await redis.pubsub('NUMSUB', livePoolChannel(pb)))[1]) === 1);
    const stats = (n: number) => ({ type: 'stats', buyers5m: n, sellers5m: 2, buyUsd5m: 10.5, sellUsd5m: 3 });
    const pub = new Redis(REDIS!);
    for (const payload of ['not json', JSON.stringify({ type: 'stats', buyers5m: 'many' }), JSON.stringify({ type: 'other' }), JSON.stringify(stats(1)), JSON.stringify({ ...stats(1.5) }), JSON.stringify(stats(2))]) {
      await pub.publish(livePoolChannel(pa), payload);
    }
    await until(() => a.of('stats').length >= 2);
    await sleep(100);
    expect(a.of('stats')).toEqual([stats(1), stats(2)]);
    expect(b.msgs).toEqual([]);
    pub.disconnect(); a.ws.close(); b.ws.close();
  });

  it('closes with 1000 ten idle minutes after the last text frame and a text frame resets the timer', async () => {
    const a2 = await build({ idleMs: 400, pollMs: 60_000 });
    try {
      const root = urlOf(a2);
      const [p1, p2] = [newPool(), newPool()];
      serve(p1, [doc([])]); serve(p2, [doc([])]);
      const [idle, chatty] = [await open(p1, { root }), await open(p2, { root })];
      const t0 = Date.now();
      for (let i = 0; i < 4; i++) { await sleep(150); chatty.ws.send('ping'); }
      expect(await idle.closed).toBe(1000);
      expect(chatty.ws.readyState).toBe(WebSocket.OPEN);
      expect(Date.now() - t0).toBeLessThan(5000);
      expect(await chatty.closed).toBe(1000);
      expect(Date.now() - t0).toBeGreaterThanOrEqual(600 + 400 - 50);
    } finally { await a2.close(); }
  });

  it('a governor refusal and a CoinGecko error skip a tick: sockets stay open and the next tick resumes', async () => {
    const pool = newPool();
    const { calls } = serve(pool, [new Error('boom'), new Error('boom'), doc(many(2))]);
    governor.refuse = true;
    const c = await open(pool);
    await sleep(300); // refused: no fetch at all
    expect(calls).toHaveLength(0);
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
    governor.refuse = false;
    await until(() => calls.length >= 2); // the CoinGecko errors (CgClient retries inside; the poller only skips)
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
    await until(() => c.of('trade').length === 2);
    c.ws.close();
  });

  it('pins: one message per mint, one more per change, nothing when nothing changed; at most 2 sockets per wallet', async () => {
    const wallet = addr('PinWallet'), [m1, m2, m3] = [addr('PinM1'), addr('PinM2'), addr('PinM3')];
    const [w1] = await db.insert(watches).values({ wallet, mint: m1, pool: 'p', dex: 'other', cluster: 'mainnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED' }).returning({ id: watches.id });
    const [other] = await db.insert(watches).values({ wallet: addr('Someone'), mint: m2, pool: 'p', dex: 'other', cluster: 'mainnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED' }).returning({ id: watches.id });
    const inc = (watchId: string, level: string) => ({ watchId, level, signals: { codes: ['S1'], symbol: null, drill: false }, headline: { key: 'h' }, callStatus: 'pending' });
    await db.insert(incidents).values(inc(other!.id, '3')); // another wallet's incident is not visible
    const verdict = (mint: string, level: string, age: number) => ({ mint, level, score: 1, payload: {}, hash: randomBytes(8).toString('hex'), rulesVersion: 'v', createdAt: new Date(Date.now() - age) });
    await db.insert(xrayVerdicts).values([verdict(m1, 'CLEAN', 60_000), verdict(m1, 'CAUTION', 10_000), verdict(m2, 'DANGER', 2 * 3_600_000)]); // m2: too old
    const auth = { authorization: await bearer(wallet) };
    const c = await connect(`/v1/live/pins?mints=${m1},${m2},${m3}`, auth, PinMessage);
    await until(() => c.msgs.length >= 3);
    expect(c.msgs).toEqual([
      { type: 'pin', mint: m1, level: 'CAUTION', incidentLevel: 0 },
      { type: 'pin', mint: m2, level: null, incidentLevel: 0 },
      { type: 'pin', mint: m3, level: null, incidentLevel: 0 },
    ]);
    await sleep(400); // five polls, nothing changed
    expect(c.msgs).toHaveLength(3);
    const [i] = await db.insert(incidents).values(inc(w1!.id, '2')).returning({ id: incidents.id });
    await until(() => c.msgs.length >= 4);
    await sleep(300);
    expect(c.msgs.slice(3)).toEqual([{ type: 'pin', mint: m1, level: 'CAUTION', incidentLevel: 2 }]);
    const second = await connect(`/v1/live/pins?mints=${m1}`, auth, PinMessage);
    expect(await status(`/v1/live/pins?mints=${m1}`, auth)).toBe(429);
    await db.update(incidents).set({ resolvedAt: new Date() }).where(eq(incidents.id, i!.id));
    await until(() => c.msgs.length >= 5);
    expect(c.msgs[4]).toEqual({ type: 'pin', mint: m1, level: 'CAUTION', incidentLevel: 0 });
    c.ws.close(); second.ws.close();
  });

  it('a failed handshake never leaks the install slot', async () => {
    const h = await install(), port = (app.server.address() as { port: number }).port, pool = newPool();
    serve(pool, [doc([])]);
    const ok = { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': randomBytes(16).toString('base64'), 'x-install-token': h };
    const raw = (headers: Record<string, string>, fin = false) => new Promise<string>((res) => {
      const s = net.connect(port, '127.0.0.1');
      let buf = '';
      s.on('data', (d) => { buf += d; }); s.on('close', () => res(buf)); s.on('error', () => {});
      s.write(`GET /v1/live?pool=${pool}&token=${TOKEN} HTTP/1.1\r\nHost: x\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
      if (fin) s.end();
    });
    for (let i = 0; i < 3; i++) {
      expect(await raw({ ...ok, Upgrade: 'h2c' })).toMatch(/^HTTP\/1.1 400/);
      expect(await raw({ ...ok, 'Sec-WebSocket-Key': 'bad' })).toMatch(/^HTTP\/1.1 400/);
      expect(await raw({ ...ok, 'Sec-WebSocket-Version': '12' })).toMatch(/^HTTP\/1.1 400/);
      await raw(ok, true); // the client hangs up while the server still checks access
    }
    await sleep(150);
    const three = [await connect(`/v1/live?pool=${pool}&token=${TOKEN}`, { 'x-install-token': h }, LiveMessage), await connect(`/v1/live?pool=${pool}&token=${TOKEN}`, { 'x-install-token': h }, LiveMessage), await connect(`/v1/live?pool=${pool}&token=${TOKEN}`, { 'x-install-token': h }, LiveMessage)];
    expect(await status(`/v1/live?pool=${pool}&token=${TOKEN}`, { 'x-install-token': h })).toBe(429); // exactly the three real sockets hold slots
    three.forEach((c) => c.ws.close());
  });

  it('20 open-and-close cycles on one pool cost one call per poll interval', async () => {
    const a2 = await build({ pollMs: 20_000, opensPerMin: 100 });
    try {
      const root = urlOf(a2), pool = newPool();
      const { calls } = serve(pool, [doc(many(2))]);
      for (let i = 0; i < 20; i++) { const c = await open(pool, { root }); await until(() => c.of('trade').length === 2); c.ws.close(); await c.closed; }
      expect(calls.length).toBe(1);
    } finally { await a2.close(); }
  });

  it('20 distinct pools in a burst stay within the process-wide call budget', async () => {
    const a2 = await build({ pollMs: 20_000, opensPerMin: 100 }); // budget: 5 pools x 3 polls a minute = 15 calls
    try {
      const root = urlOf(a2), entries = Array.from({ length: 20 }, () => { const p = newPool(); return serve(p, [doc(many(1))]); });
      const pools = [...served.entries()].slice(-20).map(([p]) => p);
      for (const p of pools) { const c = await open(p, { root }); await sleep(10); expect(c.ws.readyState).toBe(WebSocket.OPEN); c.ws.close(); await c.closed; }
      expect(entries.reduce((n, e) => n + e.calls.length, 0)).toBeLessThanOrEqual(15);
    } finally { await a2.close(); }
  });

  it('a pool CoinGecko does not know closes with 4404, frees the slot and is refused with 404 without a call', async () => {
    const pool = newPool(), other = newPool(), h = { 'x-install-token': await install() };
    const { calls } = serve(pool, [404]);
    serve(other, [doc([])]);
    const c = await connect(`/v1/live?pool=${pool}&token=${TOKEN}`, h, LiveMessage);
    expect(await c.closed).toBe(4404);
    expect(await status(`/v1/live?pool=${pool}&token=${TOKEN}`, h)).toBe(404);
    expect(calls).toHaveLength(1);
    const three = [1, 2, 3].map(() => connect(`/v1/live?pool=${other}&token=${TOKEN}`, h, LiveMessage));
    const open3 = await Promise.all(three); // all three slots are free
    open3.forEach((x) => x.ws.close());
  });

  it('the 21st open of one install in a minute gets 429', async () => {
    const pool = newPool(), h = { 'x-install-token': await install() };
    serve(pool, [doc([])]);
    for (let i = 0; i < 20; i++) { const c = await connect(`/v1/live?pool=${pool}&token=${TOKEN}`, h, LiveMessage); c.ws.close(); await c.closed; }
    expect(await status(`/v1/live?pool=${pool}&token=${TOKEN}`, h)).toBe(429);
  });

  it('two swaps of one transaction that arrive on different ticks are both delivered once, each with its own values', async () => {
    const pool = newPool();
    const swap1: Trade = { tx: 'same', id: 'solana_same_80', at: T0, price: 0.5 }, swap2: Trade = { tx: 'same', id: 'solana_same_50', at: T0 + 1000, price: 0.9 };
    const { calls } = serve(pool, [doc([swap1]), doc([swap1, swap2]), doc([swap1, swap2])]);
    const c = await open(pool);
    await until(() => calls.length >= 3);
    await sleep(100);
    expect(c.of('trade').map((t) => t.tx)).toEqual(['same', 'same']);
    expect(c.of('price').map((p) => p.usd)).toEqual([0.5, 0.9]);
    c.ws.close();
  });

  it('two sockets on one pool with different tokens get their own insider flags', async () => {
    const pool = newPool();
    serve(pool, [doc([{ tx: 'a', at: T0, wallet: W_INSIDER }, { tx: 'b', at: T0 + 1000, wallet: W_OTHER }])]);
    const [a, b] = [await open(pool, { token: TOKEN }), await open(pool, { token: TOKEN2 })];
    await until(() => a.of('trade').length === 2 && b.of('trade').length === 2);
    expect(a.of('trade').map((t) => t.insider)).toEqual([true, false]);
    expect(b.of('trade').map((t) => t.insider)).toEqual([false, true]);
    a.ws.close(); b.ws.close();
  });

  it('closing the server closes every socket with 1001 and leaves no timers', async () => {
    const before = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    const a2 = await build({});
    const root = urlOf(a2);
    const [l1, l2] = [newPool(), newPool()];
    serve(l1, [doc(many(1))]); serve(l2, [doc(many(1))]);
    const pins = await connect(`/v1/live/pins?mints=${TOKEN}`, { authorization: await bearer(addr('Closer')) }, PinMessage, root);
    const lives = [await open(l1, { root }), await open(l2, { root })];
    await sleep(150);
    const gone = [pins, ...lives].map((c) => c.closed);
    await a2.close();
    expect(await Promise.all(gone)).toEqual([1001, 1001, 1001]);
    await sleep(20);
    expect(process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length).toBeLessThanOrEqual(before);
    for (const p of await redis.zrange(LIVE_WANT_KEY, 0, -1)) if (p.startsWith('Scry')) await redis.zrem(LIVE_WANT_KEY, p);
  });
});
