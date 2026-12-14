// WebSocket endpoints of the api process (ADR-0025): `WS /v1/live?pool=&token=` and `WS /v1/live/pins?mints=`.
// `ws` with `noServer` and the `upgrade` event of the HTTP server; access is checked before the handshake with the functions of the HTTP routes.
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { Address, LiveMessage, PinMessage, wsRoutes } from '@scry/shared';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { WebSocket, WebSocketServer } from 'ws';
import type { Auth } from '../auth/index.js';
import type { CgClient, CgError } from '../cg/client.js';
import { CG_TTL } from '../cg/ttl.js';
import { excludedVoters } from '../radar/exclude.js';
import * as C from './config.js';
import { readPins } from './pins.js';
import { parseLiveTrades, type LiveTrade } from './trades.js';

/** Intervals and limits; tests pass smaller values. */
export type LiveOptions = {
  pollMs: number; idleMs: number; pingMs: number; wantRefreshMs: number; pinsMs: number; insiderRefreshMs: number; closeGraceMs: number;
  maxPools: number; maxPerInstall: number; maxBuffered: number; now: () => number; opensPerMin: number; pinOpensPerMin: number; callBudget: number; notFoundMs: number;
};
export const LIVE_DEFAULTS: LiveOptions = {
  pollMs: C.LIVE_POLL_MS, idleMs: C.LIVE_IDLE_MS, pingMs: C.LIVE_PING_MS, wantRefreshMs: C.LIVE_WANT_REFRESH_MS, pinsMs: C.PINS_POLL_MS,
  insiderRefreshMs: C.LIVE_INSIDER_REFRESH_MS, closeGraceMs: 1000, maxPools: C.LIVE_MAX_POOLS, maxPerInstall: C.LIVE_MAX_SOCKETS_PER_INSTALL,
  maxBuffered: C.LIVE_MAX_BUFFERED, now: Date.now,
  opensPerMin: C.LIVE_OPENS_PER_MIN, pinOpensPerMin: C.PINS_OPENS_PER_MIN, callBudget: 0, notFoundMs: C.LIVE_NOT_FOUND_MS,
};

export type LiveDeps = { auth: Pick<Auth, 'installOf' | 'jwtOf'>; db: PostgresJsDatabase; redis: Redis; cg?: CgClient; options?: Partial<LiveOptions> };

type Conn = {
  ws: WebSocket; token: string; insiders: Set<string>; insidersAt: number; lastPrice?: number;
};
type PoolState = {
  pool: string; conns: Set<Conn>; seen: Set<string>; recent: LiveTrade[]; newest?: LiveTrade; primed: boolean; running: boolean;
  /** Start of the last CoinGecko call (-Infinity: never). */
  polledAt: number;
  poll?: NodeJS.Timeout; want?: NodeJS.Timeout;
};

const NOT_FOUND = [404, 'Not Found'] as const;
const noop = () => {};
const send = (ws: WebSocket, msg: unknown, schema: { safeParse(v: unknown): { success: boolean } }, max: number): void => {
  if (ws.readyState !== WebSocket.OPEN || !schema.safeParse(msg).success) return; // never send what the contract does not accept
  ws.send(JSON.stringify(msg));
  if (ws.bufferedAmount > max) ws.terminate();
};

export async function liveRoutes(app: FastifyInstance, d: LiveDeps): Promise<void> {
  const o = { ...LIVE_DEFAULTS, ...d.options };
  // never more poll calls than maxPools pollers would make: the bound holds however sockets come and go
  const callBudget = o.callBudget || Math.floor(o.maxPools * 60_000 / o.pollMs);
  const callTimes: number[] = [];
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const sockets = new Set<WebSocket>();
  const timers = new Set<NodeJS.Timeout>(); // per-socket timers, cleared with the socket
  const pools = new Map<string, PoolState>();
  const perInstall = new Map<string, number>();
  const perWallet = new Map<string, number>();
  /** Pools that stopped polling this long ago are dropped; until then a new socket reuses their result instead of polling. */
  const kept = new Map<string, PoolState>();
  /** Pools CoinGecko answered 404 for: pool -> expiry. Bounded; refused at upgrade without any call. */
  const notFound = new Map<string, number>();
  // Limit: fixed one-minute windows in memory (the Redis `hourlyHit` limiter has an hour window); bounded, per process. The api runs 2 replicas, so a client can open up to twice this many; an exact limit would need a shared Redis bucket.
  const opens = new Map<string, { n: number; start: number }>();
  const opened = (key: string, max: number): boolean => {
    const t = o.now();
    let e = opens.get(key);
    if (!e || t - e.start >= 60_000) {
      if (opens.size >= 10_000) for (const [k, v] of opens) { if (t - v.start >= 60_000) opens.delete(k); }
      if (opens.size >= 10_000) opens.delete(opens.keys().next().value as string);
      e = { n: 0, start: t };
      opens.set(key, e);
    }
    return ++e.n <= max;
  };
  let sub: Redis | undefined;
  let closing = false;

  const subscriber = (): Redis => {
    if (sub) return sub;
    sub = d.redis.duplicate();
    sub.on('error', noop);
    sub.on('message', (channel: string, raw: string) => {
      const ps = pools.get(channel.slice(C.livePoolChannel('').length));
      if (!ps) return;
      let msg: unknown;
      try { msg = JSON.parse(raw); } catch { return; }
      const m = LiveMessage.safeParse(msg);
      if (!m.success || m.data.type !== 'stats') return; // trades and prices come from the poller here, stats only from the worker
      for (const c of ps.conns) send(c.ws, m.data, LiveMessage, o.maxBuffered);
    });
    return sub;
  };
  const want = (pool: string) => void d.redis.zadd(C.LIVE_WANT_KEY, o.now() + C.LIVE_WANT_TTL_MS, pool).catch(noop);

  async function loadInsiders(c: Conn): Promise<void> {
    try { c.insiders = new Set(await excludedVoters(d.db, c.token)); c.insidersAt = o.now(); } catch { /* keep the old set; no set = nobody is an insider */ }
  }

  const tradeMsg = (c: Conn, t: LiveTrade) => ({ type: 'trade', at: t.at, side: t.side, usd: t.usd, wallet: t.wallet, insider: c.insiders.has(t.wallet), tx: t.tx });
  function pushPrice(c: Conn, t: LiveTrade | undefined): void {
    const usd = t?.prices[c.token];
    if (t === undefined || usd === undefined || usd === c.lastPrice) return;
    c.lastPrice = usd;
    send(c.ws, { type: 'price', at: t.at, usd }, LiveMessage, o.maxBuffered);
  }

  async function tick(ps: PoolState): Promise<void> {
    if (ps.running || !d.cg) return;
    const t0 = o.now();
    while (callTimes.length && callTimes[0]! <= t0 - 60_000) callTimes.shift();
    if (callTimes.length >= callBudget) return; // over the process-wide budget: this tick is skipped, the socket stays open
    callTimes.push(t0);
    ps.polledAt = t0;
    ps.running = true;
    try {
      // P2 (live cards): a refused or failed call skips this tick, the next one tries again; the TTL is below the poll interval
      const { data } = await d.cg.get(`/onchain/networks/solana/pools/${ps.pool}/trades`, {}, { ttlSec: CG_TTL.poolTradesLive, priority: 2 });
      const trades = parseLiveTrades(data);
      const fresh = trades.filter((t) => !ps.seen.has(t.key));
      for (const t of fresh) ps.seen.add(t.key);
      while (ps.seen.size > C.LIVE_SEEN_MAX) ps.seen.delete(ps.seen.values().next().value as string);
      const batch = fresh.slice(-(ps.primed ? C.LIVE_MAX_PER_TICK : C.LIVE_BACKFILL));
      ps.primed = true;
      ps.recent = [...ps.recent, ...batch].slice(-C.LIVE_BACKFILL);
      ps.newest = trades.at(-1) ?? ps.newest;
      await Promise.all([...ps.conns].filter((c) => o.now() - c.insidersAt >= o.insiderRefreshMs).map(loadInsiders));
      for (const c of ps.conns) {
        for (const t of batch) send(c.ws, tradeMsg(c, t), LiveMessage, o.maxBuffered);
        pushPrice(c, trades.at(-1));
      }
    } catch (e) {
      if ((e as CgError).status === 404) poolNotFound(ps);
      /* any other error (governor refusal, CoinGecko, parse): sockets stay open */
    } finally { ps.running = false; }
  }

  function poolNotFound(ps: PoolState): void {
    if (notFound.size >= 1000) notFound.delete(notFound.keys().next().value as string);
    notFound.set(ps.pool, o.now() + o.notFoundMs);
    for (const c of [...ps.conns]) c.ws.close(C.CLOSE_POOL_NOT_FOUND, 'pool not found');
  }

  function prune(): void {
    const t = o.now();
    for (const [k, v] of kept) if (t - v.polledAt >= o.pollMs) kept.delete(k);
    while (kept.size > 100) kept.delete(kept.keys().next().value as string);
  }

  function join(pool: string, c: Conn): PoolState | undefined {
    let ps = pools.get(pool);
    if (!ps) {
      if (pools.size >= o.maxPools) return undefined;
      prune();
      ps = kept.get(pool) ?? { pool, conns: new Set(), seen: new Set(), recent: [], primed: false, running: false, polledAt: -Infinity };
      kept.delete(pool);
      const st = ps;
      st.poll = setInterval(() => void tick(st), o.pollMs);
      st.want = setInterval(() => want(pool), o.wantRefreshMs);
      pools.set(pool, st);
      void subscriber().subscribe(C.livePoolChannel(pool)).catch(noop);
    }
    want(pool);
    for (const t of ps.recent) send(c.ws, tradeMsg(c, t), LiveMessage, o.maxBuffered);
    pushPrice(c, ps.newest);
    ps.conns.add(c);
    // a pool polled less than one interval ago is not polled again on join
    if (o.now() - ps.polledAt >= o.pollMs) void tick(ps);
    return ps;
  }
  function leave(ps: PoolState, c: Conn): void {
    ps.conns.delete(c);
    if (ps.conns.size || pools.get(ps.pool) !== ps) return;
    clearInterval(ps.poll); clearInterval(ps.want);
    pools.delete(ps.pool);
    void sub?.unsubscribe(C.livePoolChannel(ps.pool)).catch(noop);
    if (!closing && ps.polledAt > -Infinity && !notFound.has(ps.pool)) { kept.set(ps.pool, ps); prune(); }
  }

  /** Ping and pong; returns what the caller must run when the socket closes. */
  function keepAlive(ws: WebSocket, extra: NodeJS.Timeout[]): void {
    let alive = true;
    ws.on('pong', () => { alive = true; });
    ws.on('error', noop);
    const ping = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); }, o.pingMs);
    for (const t of [ping, ...extra]) timers.add(t);
    ws.once('close', () => { for (const t of [ping, ...extra]) { clearTimeout(t); timers.delete(t); } sockets.delete(ws); });
    sockets.add(ws);
  }

  function onLive(ws: WebSocket, pool: string, c: Conn): void {
    c.ws = ws;
    let idle: NodeJS.Timeout;
    const arm = () => { clearTimeout(idle); timers.delete(idle); idle = setTimeout(() => ws.close(C.CLOSE_NORMAL), o.idleMs); timers.add(idle); };
    arm();
    ws.on('message', (_data, isBinary) => { if (!isBinary) arm(); });
    const ps = join(pool, c);
    keepAlive(ws, []);
    ws.once('close', () => { clearTimeout(idle); timers.delete(idle); if (ps) leave(ps, c); });
    if (!ps) ws.close(C.CLOSE_TRY_AGAIN_LATER, 'too many pools');
  }

  function onPins(ws: WebSocket, wallet: string, mints: string[]): void {
    const last = new Map<string, string>();
    let busy = false;
    const run = async () => {
      if (busy) return;
      busy = true;
      try {
        for (const p of await readPins(d.db, wallet, mints, o.now())) {
          const key = JSON.stringify(p);
          if (last.get(p.mint) === key) continue;
          last.set(p.mint, key);
          send(ws, p, PinMessage, o.maxBuffered);
        }
      } catch { /* the next round tries again */ } finally { busy = false; }
    };
    const poll = setInterval(() => void run(), o.pinsMs);
    keepAlive(ws, [poll]);
    void run();
  }

  const reject = (socket: Duplex, [code, text]: readonly [number, string]) =>
    socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => socket.destroy());
  /** Counts one more socket for `key` under `max`, or says no. The returned release is idempotent. */
  const take = (m: Map<string, number>, key: string, max: number): (() => void) | undefined => {
    const n = m.get(key) ?? 0;
    if (n >= max) return undefined;
    m.set(key, n + 1);
    let done = false;
    return () => { if (done) return; done = true; const k = (m.get(key) ?? 1) - 1; if (k > 0) m.set(key, k); else m.delete(key); };
  };

  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const live = url.pathname === wsRoutes.live.path;
    if (!live && url.pathname !== wsRoutes.livePins.path) return void reject(socket, NOT_FOUND);
    if (closing) return void reject(socket, [503, 'Service Unavailable']);
    const one = (k: string) => { const v = url.searchParams.getAll(k); return v.length === 1 ? v[0] : undefined; };
    if (live) {
      const install = await d.auth.installOf(req.headers);
      if (!install) return void reject(socket, [401, 'Unauthorized']);
      if (closing || socket.destroyed) return void socket.destroy();
      if (!opened(`i:${install}`, o.opensPerMin)) return void reject(socket, [429, 'Too Many Requests']);
      const pool = Address.safeParse(one('pool')), token = Address.safeParse(one('token'));
      if (!pool.success || !token.success) return void reject(socket, [400, 'Bad Request']);
      if ((notFound.get(pool.data) ?? 0) > o.now()) return void reject(socket, NOT_FOUND);
      notFound.delete(pool.data);
      const release = take(perInstall, install, o.maxPerInstall);
      if (!release) return void reject(socket, [429, 'Too Many Requests']);
      socket.once('close', release); // whatever happens to the handshake, the slot is freed when the socket goes (release is idempotent)
      const c: Conn = { ws: undefined as never, token: token.data, insiders: new Set(), insidersAt: 0 }; // `ws` is set at the handshake
      await loadInsiders(c);
      if (socket.destroyed || closing) { release(); return void socket.destroy(); }
      wss.handleUpgrade(req, socket, head, (ws) => onLive(ws, pool.data, c));
      return;
    }
    const who = await d.auth.jwtOf(req.headers, app.log);
    if (!who) return void reject(socket, [401, 'Unauthorized']);
    if (closing || socket.destroyed) return void socket.destroy();
    if (!opened(`w:${who.wallet}`, o.pinOpensPerMin)) return void reject(socket, [429, 'Too Many Requests']);
    const mints = one('mints')?.split(',') ?? [];
    if (!mints.length || mints.length > C.PINS_MAX_MINTS || new Set(mints).size !== mints.length || !mints.every((m) => Address.safeParse(m).success)) return void reject(socket, [400, 'Bad Request']);
    const release = take(perWallet, who.wallet, C.PINS_MAX_SOCKETS_PER_WALLET);
    if (!release) return void reject(socket, [429, 'Too Many Requests']);
    socket.once('close', release);
    wss.handleUpgrade(req, socket, head, (ws) => onPins(ws, who.wallet, mints));
  }

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    upgrade(req, socket, head).catch(() => { if (!socket.destroyed) reject(socket, [500, 'Internal Server Error']); });
  };
  app.server.on('upgrade', onUpgrade);

  // preClose: Fastify's own close waits for open connections, upgraded sockets included, so they must be closed first
  app.addHook('preClose', async () => {
    closing = true;
    app.server.off('upgrade', onUpgrade);
    for (const ps of pools.values()) { clearInterval(ps.poll); clearInterval(ps.want); }
    pools.clear(); kept.clear();
    const open = [...sockets];
    const closed = Promise.all(open.map((ws) => new Promise<void>((res) => { if (ws.readyState === WebSocket.CLOSED) res(); else ws.once('close', () => res()); })));
    for (const ws of open) ws.close(C.CLOSE_GOING_AWAY);
    let grace: NodeJS.Timeout;
    await Promise.race([closed, new Promise<void>((res) => { grace = setTimeout(res, o.closeGraceMs); })]).finally(() => clearTimeout(grace));
    for (const ws of open) ws.terminate();
    for (const t of timers) clearTimeout(t);
    timers.clear();
    wss.close();
    await sub?.quit().catch(noop);
  });
}
